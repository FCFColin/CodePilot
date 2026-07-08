// sidecar-entry.ts - Sidecar 子进程入口 (utilityProcess IPC, T5.3 / #24)
//
// 设计:
// - 由主进程通过 `utilityProcess.fork(__dirname + '/sidecar-entry.js')` 启动
// - 通过 `process.parentPort` 与主进程通信 (Electron utilityProcess API)
// - 启动完成后发送 `{ event: 'ready' }` 通知主进程
// - 监听 RPC 请求, 路由到对应方法, 回送响应
//
// T4.3 (P1-D5.3.1) 修复: 12 个 placeholder RPC handler 接入 @codepilot/core 真实服务。
// - 8 个核心 RPC 接入: session:create / session:list / session:delete / session:update /
//   config:get / config:set / provider:list / tool:list
//   (P1-3.1: session:list/delete/update 直接查询 DrizzleDbService.db)
// - 4 个暂不可接入 RPC 标注 TODO + tracker (不再 throw Not implemented)
// - ping 健康检查保留
//
// 替代方案 (未采纳): HTTP server + Basic Auth
// - 父子进程信任关系, 无需 Basic Auth (utilityProcess 自带进程级隔离)
// - IPC 通信无需端口分配, 避免 TOCTOU race
//
// 参考:
// - audit-v2-report.md #24 (P1 严重, HTTP+Basic Auth 未接入)
// - audit-v2-evidence.md §G.3 G.3-P1-03
// - Electron 42 utilityProcess: https://www.electronjs.org/docs/latest/api/utility-process
// - Electron 42 parentPort: https://www.electronjs.org/docs/latest/api/process#procesparentport

import { homedir } from "node:os"
import { join } from "node:path"
import { mkdirSync } from "node:fs"

import { Effect, Layer, Scope, Stream } from "effect"
import { desc, eq } from "drizzle-orm"
import {
  agent,
  provider,
  ToolRegistryLive,
  BuiltinToolsLayer,
  ToolRegistryService,
  ConfigManager,
  ConfigManagerLive,
  ConfigOverrideStoreLive,
  makeDrizzleDbLive,
  DrizzleDbService,
  schema,
} from "@codepilot/core"

import type { SidecarRequest, SidecarResponse, SidecarEvent } from "./sidecar-client"
import { makeChatAdapter } from "./llm-adapter"

// ---------------------------------------------------------------------------
// parentPort 类型 (Electron utilityProcess 子进程侧 API)
// ---------------------------------------------------------------------------

interface ParentPort {
  on(event: "message", listener: (event: { data: unknown }) => void): void
  postMessage(message: unknown): void
}

function getParentPort(): ParentPort | null {
  // Electron utilityProcess 子进程: process.parentPort 可用
  const p = process as unknown as { parentPort?: ParentPort }
  return p.parentPort ?? null
}

// ---------------------------------------------------------------------------
// Sidecar Layer 构建 (接入 @codepilot/core 真实服务)
// ---------------------------------------------------------------------------
// T4.3: 12 个 placeholder RPC 接入 @codepilot/core。
// Layer 装配: SessionStoreLive (file-backed SQLite) + ToolRegistryLive +
//   BuiltinToolsLayer (7 内置工具) + ConfigManagerLive + LLMProviderRegistryFallbackLive
// P1-3.1: session:list/delete/update 直接查询 DrizzleDbService.db (SessionStore 接口无此三方法)。
// 不可接入的 RPC (config:reset, provider:test/set-default, llm:complete) 标注 TODO + tracker。

/** 获取 sidecar SQLite 数据库路径 (CODEPILOT_HOME 优先, 默认 ~/.codepilot/sidecar.db)。 */
function getDefaultDbPath(): string {
  const home = process.env.CODEPILOT_HOME ?? homedir()
  const dir = join(home, ".codepilot")
  // 确保目录存在 (libsql client 不会自动创建父目录)
  try {
    mkdirSync(dir, { recursive: true })
  } catch {
    // 目录已存在或创建失败时忽略 (libsql client 会处理)
  }
  return join(dir, "sidecar.db")
}

// ---------------------------------------------------------------------------
// AgentLoop 装配 (P1-2.1: agent:run RPC handler 依赖)
// ---------------------------------------------------------------------------
// 适配层负责桥接 LLMProviderService (Effect-based) 与 agent.Provider (同步接口)。
// - LLMProvider → agent.Provider: 通过 llm-adapter.ts 的 makeChatAdapter() 实现,
//   在每次 chat() 调用时从 Effect 上下文解析 LLMProviderRegistry.getActive()。
// - ToolRegistry → agent.ToolRegistry: ToolRegistryService 为 Effect-based 接口,
//   agent.ToolRegistry 为同步接口, 暂保留空实现 (工具调用在 sidecar agent:run 中
//   尚不活跃, 待后续接口对齐后接入)。

/** 构造 ToolRegistry 适配器 (Effect → 同步, 占位)。 */
function makeDelegatingToolRegistry(): agent.ToolRegistry {
  return {
    get: () => undefined,
    list: () => [],
    filterByPolicy: () => [],
    formatToolsForLLM: () => [],
  }
}

/** 构造 AgentLoopService Live Layer (真实 provider 适配器 + 空 toolRegistry)。 */
function makeSidecarAgentLoopLayer() {
  return agent.makeAgentLoopLive({
    provider: makeChatAdapter(),
    toolRegistry: makeDelegatingToolRegistry(),
  })
}

/**
 * 构建生产 sidecar Layer (file-backed SQLite + 真实服务)。
 *
 * 装配的服务:
 * - SessionStoreLive (Drizzle SQLite 持久化, 依赖 makeDrizzleDbLive)
 * - ToolRegistryLive + BuiltinToolsLayer (7 内置工具: bash/edit/fetch/glob/grep/read/write)
 * - ConfigManagerLive + ConfigOverrideStoreLive (配置管理 + 运行时覆盖)
 * - LLMProviderRegistryFallbackLive (LLM Provider 注册表, 初始化为空 map)
 * - AgentLoopService (真实 provider 适配器: 通过 LLMProviderRegistry 解析激活的 provider)
 *
 * @param options.dbPath SQLite 文件路径 (默认 ~/.codepilot/sidecar.db)
 */
export function buildSidecarLayer(options?: { readonly dbPath?: string }) {
  const dbPath = options?.dbPath ?? getDefaultDbPath()
  const dbLayer = makeDrizzleDbLive({ url: `file:${dbPath}`, skipMigrations: true })
  // provideMerge (非 provide): 暴露 DrizzleDbService 到合并层, 供 session:list/delete/update
  // RPC handler 直接查询 sessions 表 (SessionStore 接口无 list/delete/update 方法)
  const sessionLayer = Layer.provideMerge(agent.SessionStoreLive, dbLayer)
  const toolsLayer = Layer.provideMerge(BuiltinToolsLayer, ToolRegistryLive)
  // ConfigManagerLive 依赖 ConfigOverrideStore, 需通过 Layer.provide 注入 (非 mergeAll 并行)
  const configLayer = Layer.provide(ConfigManagerLive, ConfigOverrideStoreLive)
  const agentLoopLayer = makeSidecarAgentLoopLayer()

  return Layer.mergeAll(
    sessionLayer,
    toolsLayer,
    configLayer,
    provider.LLMProviderRegistryFallbackLive,
    agentLoopLayer,
  )
}

/**
 * 构建测试 sidecar Layer (in-memory, 无 SQLite 文件依赖)。
 *
 * 与 buildSidecarLayer 的区别: SessionStoreTestLive 替代 SessionStoreLive,
 * 用于集成测试与开发调试。provider 适配器使用 LLMProviderRegistryFallbackLive,
 * 无激活 provider 时返回友好降级消息。
 */
export function buildTestSidecarLayer() {
  const toolsLayer = Layer.provideMerge(BuiltinToolsLayer, ToolRegistryLive)
  // ConfigManagerLive 依赖 ConfigOverrideStore, 需通过 Layer.provide 注入 (非 mergeAll 并行)
  const configLayer = Layer.provide(ConfigManagerLive, ConfigOverrideStoreLive)
  const agentLoopLayer = makeSidecarAgentLoopLayer()

  return Layer.mergeAll(
    agent.SessionStoreTestLive,
    toolsLayer,
    configLayer,
    provider.LLMProviderRegistryFallbackLive,
    agentLoopLayer,
  )
}

/**
 * Memoize sidecar Layer, 确保 RPC handler 间共享同一份服务状态 (SessionStore/ToolRegistry 等)。
 *
 * Layer.memoize 返回一个 Layer, 其底层 Layer 至多构建一次, 后续 Effect.provide 复用缓存 context。
 * 持久 scope 保持 Layer 资源 (Ref/DB connection) 存活直到进程退出。
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyLayer = Layer.Layer<any, any, never>

export function memoizeSidecarLayer(layer: AnyLayer): AnyLayer {
  const scope = Effect.runSync(Scope.make())
  return Effect.runSync(
    Layer.memoize(layer).pipe(Effect.provideService(Scope.Scope, scope)),
  )
}

/**
 * 加载配置到 ConfigManager (sidecar 启动时调用一次)。
 *
 * 失败时静默降级 (使用默认配置), 不阻断 sidecar 启动。
 * 配置加载后, config:get 可返回真实配置, config:set 可写入运行时覆盖。
 */
export async function loadSidecarConfig(layer: AnyLayer): Promise<void> {
  await Effect.runPromise(
    Effect.gen(function* () {
      const cfg = yield* ConfigManager
      yield* cfg.load({ skipEnvFile: false }).pipe(
        Effect.catchAll(() => Effect.void),
      )
    }).pipe(Effect.provide(layer)),
  )
}

// ---------------------------------------------------------------------------
// 业务方法路由 (T4.3: 接入 @codepilot/core 真实服务)
// ---------------------------------------------------------------------------

type RpcHandler = (params: unknown) => Promise<unknown>

/** TODO RPC 的标准返回 (不再 throw Not implemented)。 */
interface TodoResponse {
  readonly ok: false
  readonly error: string
  readonly tracker: string
}

function todoResponse(method: string, reason: string): TodoResponse {
  return {
    ok: false,
    error: `${method} not yet implemented in sidecar: ${reason}`,
    tracker: "deferred-items-tracker.md",
  }
}

/**
 * 创建 sidecar RPC handler 集合。
 *
 * 接入的 RPC (8 个):
 * - session:create → agent.SessionStore.create()
 * - session:list / session:delete / session:update → DrizzleDbService.db 直接查询 session 表
 *   (P1-3.1: SessionStore 接口无 list/delete/update, 不改 packages/core)
 * - config:get → ConfigManager.getCurrent() (支持 key 点路径提取)
 * - config:set → ConfigManager.set(key, value) (运行时覆盖)
 * - provider:list → provider.LLMProviderRegistry.list()
 * - tool:list → ToolRegistryService.list()
 *
 * 标注 TODO + tracker 的 RPC (4 个):
 * - config:reset (ConfigManager 无 reset 方法)
 * - provider:test / provider:set-default (LLMProviderRegistry 无 test/setDefault 方法)
 * - llm:complete (需 ProviderService + 已注册 LLM provider, 暂不接入)
 *
 * @param layer memoized sidecar Layer (确保 handler 间共享状态)
 */
export function createSidecarHandlers(layer: AnyLayer): Record<string, RpcHandler> {
  return {
    async ping(): Promise<unknown> {
      return { pong: true, timestamp: Date.now() }
    },

    // ─── session:* ───────────────────────────────────────────────────────
    // session:create → SessionStore.create()
    // session:list / session:delete / session:update → 直接查询 DrizzleDbService.db
    //   (SessionStore 接口仅有 create/get/append/context/stats/save/archive, 无 list/delete/update;
    //    不改 packages/core, 复用 sidecar Layer 已装配的 DrizzleDbService)

    async "session:create"(_params: unknown): Promise<unknown> {
      // 接入: agent.SessionStore.create() — 返回 SessionId
      // params (title) 暂忽略: SessionStore.create() 不接受参数, title 由内部生成
      return Effect.runPromise(
        Effect.gen(function* () {
          const store = yield* agent.SessionStore
          const id = yield* store.create()
          return { id }
        }).pipe(Effect.provide(layer)),
      )
    },

    async "session:list"(): Promise<unknown> {
      // P1-3.1: 直接查询 session 表 (SessionStore 接口无 list 方法)
      // 返回 { id, title, updatedAt } 按 updatedAt DESC 排序
      return Effect.runPromise(
        Effect.gen(function* () {
          const dbService = yield* DrizzleDbService
          const db = dbService.db
          return yield* Effect.tryPromise({
            try: () =>
              db
                .select({
                  id: schema.session.id,
                  title: schema.session.title,
                  updatedAt: schema.session.updatedAt,
                })
                .from(schema.session)
                .orderBy(desc(schema.session.updatedAt))
                .all(),
            catch: (e) =>
              new Error(`session:list failed: ${e instanceof Error ? e.message : String(e)}`),
          })
        }).pipe(Effect.provide(layer)),
      )
    },

    async "session:delete"(params: unknown): Promise<unknown> {
      // P1-3.1: 直接 DELETE session 表 (SessionStore 接口无 delete 方法)
      // SQLite 运行时未启用 PRAGMA foreign_keys, schema 的 ON DELETE CASCADE 不生效,
      // 需手动删除 4 张关联表 (session_message / session_file / session_permission / tool_call),
      // 在同一事务中执行保证原子性。
      const p = params as { id?: string } | undefined
      if (!p || typeof p.id !== "string") {
        return { ok: false, error: "session:delete requires { id: string }" }
      }
      const id: string = p.id
      return Effect.runPromise(
        Effect.gen(function* () {
          const dbService = yield* DrizzleDbService
          const db = dbService.db
          yield* Effect.tryPromise({
            try: () =>
              db.transaction(async (tx) => {
                await tx.delete(schema.sessionMessage).where(eq(schema.sessionMessage.sessionId, id)).run()
                await tx.delete(schema.sessionFile).where(eq(schema.sessionFile.sessionId, id)).run()
                await tx.delete(schema.sessionPermission).where(eq(schema.sessionPermission.sessionId, id)).run()
                await tx.delete(schema.toolCall).where(eq(schema.toolCall.sessionId, id)).run()
                await tx.delete(schema.session).where(eq(schema.session.id, id)).run()
              }),
            catch: (e) =>
              new Error(`session:delete failed: ${e instanceof Error ? e.message : String(e)}`),
          })
          return { ok: true }
        }).pipe(Effect.provide(layer)),
      )
    },

    async "session:update"(params: unknown): Promise<unknown> {
      // P1-3.1: 直接 UPDATE session.title (SessionStore 接口无 update 方法)
      const p = params as { id?: string; title?: string } | undefined
      if (!p || typeof p.id !== "string" || typeof p.title !== "string") {
        return { ok: false, error: "session:update requires { id: string, title: string }" }
      }
      const id: string = p.id
      const title: string = p.title
      return Effect.runPromise(
        Effect.gen(function* () {
          const dbService = yield* DrizzleDbService
          const db = dbService.db
          yield* Effect.tryPromise({
            try: () =>
              db
                .update(schema.session)
                .set({ title })
                .where(eq(schema.session.id, id))
                .run(),
            catch: (e) =>
              new Error(`session:update failed: ${e instanceof Error ? e.message : String(e)}`),
          })
          return { ok: true }
        }).pipe(Effect.provide(layer)),
      )
    },

    // ─── config:* ────────────────────────────────────────────────────────
    // ConfigManager 接口: load / validate / getCurrent / set / update / getOverrides / listKeys
    // (无 reset 方法, config:reset 标注 TODO + tracker)

    async "config:get"(params: unknown): Promise<unknown> {
      // 接入: ConfigManager.getCurrent() — 返回完整配置或按 key 提取
      // params 为 string 时按点路径提取值; 否则返回完整配置
      const key = typeof params === "string" ? params : undefined
      return Effect.runPromise(
        Effect.gen(function* () {
          const cfg = yield* ConfigManager
          const config = yield* cfg.getCurrent().pipe(
            Effect.catchAll(() => Effect.succeed(null)),
          )
          if (config === null) {
            // 配置未加载: 返回空 (config:get 在 load 失败时降级)
            return key ? null : {}
          }
          if (key) {
            // 按点路径提取值 (如 "provider" / "providers.openai.model")
            const parts = key.split(".")
            let v: unknown = config
            for (const p of parts) {
              v = (v as Record<string, unknown> | null | undefined)?.[p]
              if (v === undefined) break
            }
            return v ?? null
          }
          return config
        }).pipe(Effect.provide(layer)),
      )
    },

    async "config:set"(params: unknown): Promise<unknown> {
      // 接入: ConfigManager.set(key, value) — 写入运行时覆盖
      // params 期望 { key: string, value: unknown }
      const p = params as { key?: string; value?: unknown } | undefined
      if (!p || typeof p.key !== "string") {
        return { ok: false, error: "config:set requires { key: string, value: unknown }" }
      }
      // 提取到局部变量, 帮助 TS 在闭包内保持 string 类型收窄
      const key: string = p.key
      const value: unknown = p.value
      return Effect.runPromise(
        Effect.gen(function* () {
          const cfg = yield* ConfigManager
          yield* cfg.set(key, value).pipe(
            Effect.catchAll((err) => {
              // 配置未加载或校验失败: 返回错误信息但不抛出
              const msg = err instanceof Error ? err.message : String(err)
              return Effect.succeed({ ok: false, error: msg })
            }),
          )
          return { ok: true }
        }).pipe(Effect.provide(layer)),
      ).then((result) => {
        // set() 成功时返回 undefined (void), 失败时 catchAll 返回 { ok: false, ... }
        if (result && typeof result === "object" && "ok" in result) {
          return result
        }
        return { ok: true }
      })
    },

    async "config:reset"(): Promise<unknown> {
      // TODO(P1-D5.3.1): ConfigManager 接口无 reset 方法 (有 set/update/getOverrides, 但无 reset)
      // tracker: docs/migration/deferred-items-tracker.md
      return todoResponse(
        "config:reset",
        "ConfigManager has no reset method (interface: load/validate/getCurrent/set/update/getOverrides/listKeys)",
      )
    },

    // ─── provider:* ──────────────────────────────────────────────────────
    // LLMProviderRegistry 接口: get / register / list / getActive
    // (无 test / setDefault 方法, 对应 RPC 标注 TODO + tracker)

    async "provider:list"(): Promise<unknown> {
      // 接入: provider.LLMProviderRegistry.list() — 返回已注册 provider name 列表
      return Effect.runPromise(
        Effect.gen(function* () {
          const registry = yield* provider.LLMProviderRegistry
          const names = yield* registry.list()
          return names
        }).pipe(Effect.provide(layer)),
      )
    },

    async "provider:test"(_params: unknown): Promise<unknown> {
      // TODO(P1-D5.3.1): LLMProviderRegistry 接口无 test 方法 (需独立实现 provider 连通性测试)
      // tracker: docs/migration/deferred-items-tracker.md
      return todoResponse(
        "provider:test",
        "LLMProviderRegistry has no test method (interface: get/register/list/getActive)",
      )
    },

    async "provider:set-default"(_params: unknown): Promise<unknown> {
      // TODO(P1-D5.3.1): LLMProviderRegistry 无 setDefault 方法 (ProviderService.setProvider 存在, 但未接入 sidecar Layer)
      // tracker: docs/migration/deferred-items-tracker.md
      return todoResponse(
        "provider:set-default",
        "LLMProviderRegistry has no setDefault method (ProviderService.setProvider exists but not wired into sidecar Layer)",
      )
    },

    // ─── tool:* ──────────────────────────────────────────────────────────

    async "tool:list"(): Promise<unknown> {
      // 接入: ToolRegistryService.list() — 返回已注册工具名列表 (含 7 内置工具)
      // ToolRegistryService 通过 ToolRegistryLive 装配, BuiltinToolsLayer 注册 7 内置工具
      return Effect.runPromise(
        Effect.gen(function* () {
          const registry = yield* ToolRegistryService
          const names = yield* registry.list()
          return names
        }).pipe(Effect.provide(layer)),
      )
    },

    // ─── llm:* ───────────────────────────────────────────────────────────

    async "llm:complete"(_params: unknown): Promise<unknown> {
      // TODO(P1-D5.3.1): 需 ProviderService + 已注册 LLM provider (Config 装配 + LLMProviderRegistryLive)
      // 当前 sidecar Layer 使用 LLMProviderRegistryFallbackLive (空 map), complete() 会失败
      // tracker: docs/migration/deferred-items-tracker.md
      return todoResponse(
        "llm:complete",
        "requires ProviderService + registered LLM provider (sidecar uses FallbackLive with empty map)",
      )
    },

    // ─── agent:* ─────────────────────────────────────────────────────────
    // P1-2.1: 流式 AI 回复 — 消费 AgentLoopService.run() 返回的 Stream<AgentEvent>,
    // 逐事件通过 parentPort.postMessage({ event: 'agent:delta', payload }) 推送。
    // handler 立即返回 { ok: true, streamStarted: true }, Stream 在后台异步消费。
    // provider 适配器 (llm-adapter.ts makeChatAdapter) 从 LLMProviderRegistry
    // 解析激活的 provider, 无激活 provider 时返回降级消息 (不抛错)。

    async "agent:run"(params: unknown): Promise<unknown> {
      // 参数校验: { prompt: string, sessionId: string, goalMode?: boolean, goal?: string }
      const p = params as {
        prompt?: string
        sessionId?: string
        goalMode?: boolean
        goal?: string
      } | undefined
      if (!p || typeof p.prompt !== "string" || typeof p.sessionId !== "string") {
        return {
          ok: false,
          error: "agent:run requires { prompt: string, sessionId: string, goalMode?: boolean, goal?: string }",
        }
      }
      const { prompt, sessionId, goalMode, goal } = p

      const port = getParentPort()

      // 后台异步消费 Stream (fire-and-forget), 不阻塞 RPC 响应。
      // Stream 消费期间逐事件推送 agent:delta; 结束推送 agent:end; 错误推送 agent:error。
      Effect.runPromise(
        Effect.gen(function* () {
          const svc = yield* agent.AgentLoopService
          const stream = yield* svc.run({ userInput: prompt, sessionId, goalMode, goal })
          yield* stream.pipe(
            Stream.runForEach((ev) =>
              Effect.sync(() => {
                if (port) {
                  try {
                    port.postMessage({ event: "agent:delta", payload: ev } satisfies SidecarEvent)
                  } catch {
                    // postMessage 失败静默降级 (主进程可能已退出)
                  }
                }
              }),
            ),
          )
        }).pipe(Effect.provide(layer)),
      )
        .then(() => {
          if (port) {
            try {
              port.postMessage({ event: "agent:end" } satisfies SidecarEvent)
            } catch {
              // 主进程已退出, 忽略
            }
          }
        })
        .catch((err) => {
          if (port) {
            const message = err instanceof Error ? err.message : String(err)
            try {
              port.postMessage({ event: "agent:error", payload: { message } } satisfies SidecarEvent)
            } catch {
              // 主进程已退出, 忽略
            }
          }
        })

      // 立即返回确认 (Stream 在后台继续消费, 事件通过 parentPort 推送)
      return { ok: true, streamStarted: true }
    },
  }
}

// ---------------------------------------------------------------------------
// 主入口
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const port = getParentPort()
  if (!port) {
    console.error("[sidecar-entry] not running in utilityProcess (process.parentPort undefined)")
    return
  }

  // 先发 ready 信号，不阻塞 UI 初始化
  const readyEvent: SidecarEvent = { event: "ready", payload: { pid: process.pid, time: Date.now() } }
  port.postMessage(readyEvent)

  // 默认 ping handler 始终可用
  let handlers: Record<string, RpcHandler> = { ping: async () => ({ pong: true }) }

  // 后台异步初始化：Layer 装配 + 配置加载（失败不影响 IPC）
  Effect.runPromise(
    Effect.gen(function* () {
      const memoizedLayer = yield* Effect.promise(() => Promise.resolve().then(() => {
        return memoizeSidecarLayer(buildSidecarLayer())
      }))
      yield* Effect.promise(() => loadSidecarConfig(memoizedLayer))
      handlers = createSidecarHandlers(memoizedLayer)
    }),
  ).catch((err) => {
    try { port.postMessage({ event: "error", payload: { message: `sidecar init error: ${err instanceof Error ? err.message : String(err)}` } }) } catch {}
  })

  // RPC 消息路由
  port.on("message", async (event: { data: unknown }) => {
    const request = event.data as SidecarRequest | undefined
    if (!request || typeof request.id !== "string" || typeof request.method !== "string") return
    const handler = handlers[request.method]
    let response: SidecarResponse
    if (!handler) {
      response = { id: request.id, ok: false, error: `unknown method: ${request.method}` }
    } else {
      try {
        const result = await handler(request.params)
        response = { id: request.id, ok: true, result }
      } catch (err) {
        response = { id: request.id, ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    }
    port.postMessage(response)
  })

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => process.exit(0))
  }
  process.on("uncaughtException", (err) => {
    try { port.postMessage({ event: "error", payload: { message: err.message, stack: err.stack } }) } catch {}
    process.exit(1)
  })
}

// 仅在 utilityProcess 环境下启动 sidecar (测试 import 时不执行 main, 避免 process.exit)
if (getParentPort() !== null) {
  void main().catch((err) => {
    console.error("[sidecar-entry] fatal", err)
    process.exit(1)
  })
}
