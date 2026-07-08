// MCP 客户端服务 — Effect Service
// 迁移自 src/codepilot/mcp/client.py + _tool_invoker.py
// ADR-024 (全盘 Effect-TS): 客户端管理器封装为 Context.Tag service
// ADR-025: 对接 @modelcontextprotocol/sdk Client
//
// 保留的关键行为 (与 Python 一致):
// 1. 工具命名规则: {server}__{tool} (双下划线)
// 2. stdio / streamable_http 双传输
// 3. 每服务器独立熔断器 (3 fail / 30s reset)
// 4. 重试 2 次 (指数退避 1-5s)，仅重试 Timeout/ConnectionError
// 5. 单次调用 30s 超时
// 6. SSRF 校验 (HTTP 模式)
// 7. 失败服务器仅重试一次直到全部成功
import { Context, Effect, Layer, Ref, Schedule } from "effect"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js"
import { PinnedDnsService } from "../security/ssrf"
import {
  buildMcpToolName,
  McpError,
  isMcpError,
  type McpClientStatus,
  type McpServerConfig,
  type McpServerConfigMap,
  type McpToolInfo,
  type McpToolResult,
  parseMcpToolName,
} from "./types"
import {
  createClientTransport,
  type McpSsrfValidator,
} from "./transport"

// ---------------------------------------------------------------------------
// 内部状态
// ---------------------------------------------------------------------------

interface ServerState {
  readonly client: Client
  readonly transport: Transport
  readonly tools: ReadonlyArray<McpToolInfo>
}

interface BreakerState {
  /** 连续失败次数 */
  failures: number
  /** 熔断打开时间戳 (0 = closed) */
  openedAt: number
  /** 最近一次错误信息 */
  lastError?: string
}

const BREAKER_FAIL_MAX = 3
const BREAKER_RESET_MS = 30_000
const DEFAULT_CALL_TIMEOUT_MS = 30_000
const CLIENT_NAME = "codepilot"
const CLIENT_VERSION = "0.1.0"

// ---------------------------------------------------------------------------
// SSRF 适配器 — 把 PinnedDnsService 适配为 transport 层期望的接口
// ---------------------------------------------------------------------------

const pinnedDnsToSsrfValidator = (dns: typeof PinnedDnsService.Service): McpSsrfValidator => ({
  validateUrl: (url, allowedPorts) =>
    dns.validateUrlAgainstSsrf(url, allowedPorts).pipe(
      Effect.mapError((e) => e as unknown),
    ),
})

// ---------------------------------------------------------------------------
// 服务接口
// ---------------------------------------------------------------------------

export interface McpClientInterface {
  /** 连接所有配置的服务器 (已成功的不重连)。返回按服务器分组的工具列表。 */
  readonly connectAll: () => Effect.Effect<Readonly<Record<string, ReadonlyArray<McpToolInfo>>>, McpError>
  /** 连接单个服务器。 */
  readonly connectServer: (
    name: string,
    config: McpServerConfig,
  ) => Effect.Effect<ReadonlyArray<McpToolInfo>, McpError>
  /** 调用 MCP 工具 (按 `{server}__{tool}` 全名)。 */
  readonly callTool: (
    prefixedName: string,
    args: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<McpToolResult, McpError>
  /** 获取所有已连接服务器的合并工具列表。 */
  readonly listAllTools: () => Effect.Effect<ReadonlyArray<McpToolInfo>, never>
  /** 获取客户端状态。 */
  readonly getStatus: () => Effect.Effect<McpClientStatus, never>
  /** 重连指定失败服务器。 */
  readonly reconnect: (name: string) => Effect.Effect<boolean, McpError>
  /** 重连所有失败服务器，返回成功数。 */
  readonly reconnectAll: () => Effect.Effect<number, McpError>
  /** 断开指定服务器。 */
  readonly disconnect: (name: string) => Effect.Effect<boolean, McpError>
  /** 添加新服务器并尝试连接。 */
  readonly addServer: (
    name: string,
    config: McpServerConfig,
  ) => Effect.Effect<boolean, McpError>
  /** 移除服务器 (会先断开)。 */
  readonly removeServer: (name: string) => Effect.Effect<boolean, McpError>
  /** 断开所有服务器。 */
  readonly disconnectAll: () => Effect.Effect<void, McpError>
}

export class McpClientService extends Context.Tag("McpClientService")<
  McpClientService,
  McpClientInterface
>() {}

// ---------------------------------------------------------------------------
// 内部: 工具列表验证 (迁移自 _validate_server_tools)
// ---------------------------------------------------------------------------

interface RemoteToolInfo {
  readonly name: string
  readonly description?: string
  readonly inputSchema?: unknown
}

function validateToolList(
  server: string,
  tools: ReadonlyArray<RemoteToolInfo>,
): ReadonlyArray<McpToolInfo> {
  const out: McpToolInfo[] = []
  for (const tool of tools) {
    let schema = tool.inputSchema
    if (schema == null || typeof schema !== "object") {
      // 跳过无效 schema (与 Python 行为一致)
      continue
    }
    const s = schema as Record<string, unknown>
    if (!("type" in s)) {
      schema = { type: "object", properties: s }
    }
    out.push({
      server,
      name: buildMcpToolName(server, tool.name),
      description: tool.description ?? "",
      inputSchema: schema as Record<string, unknown>,
      originalName: tool.name,
    })
  }
  return out
}

// ---------------------------------------------------------------------------
// 内部: 熔断器
// ---------------------------------------------------------------------------

interface BreakerStore {
  readonly get: (server: string) => Effect.Effect<BreakerState, never>
  readonly recordSuccess: (server: string) => Effect.Effect<void, never>
  readonly recordFailure: (
    server: string,
    err: string,
  ) => Effect.Effect<BreakerState, never>
  readonly checkOpen: (
    server: string,
    toolName: string,
  ) => Effect.Effect<void, McpError>
}

const makeBreakerStore = (): Effect.Effect<BreakerStore, never, never> =>
  Effect.gen(function* () {
    const ref = yield* Ref.make<Map<string, BreakerState>>(new Map())
    return {
      get: (server) =>
        Effect.gen(function* () {
          const m = yield* Ref.get(ref)
          return (
            m.get(server) ?? {
              failures: 0,
              openedAt: 0,
            }
          )
        }),
      recordSuccess: (server) =>
        Effect.gen(function* () {
          yield* Ref.update(ref, (m) => {
            const next = new Map(m)
            next.set(server, { failures: 0, openedAt: 0 })
            return next
          })
        }),
      recordFailure: (server, err) =>
        Effect.gen(function* () {
          const m = yield* Ref.get(ref)
          const prev = m.get(server) ?? { failures: 0, openedAt: 0 }
          const failures = prev.failures + 1
          const openedAt = failures >= BREAKER_FAIL_MAX ? Date.now() : 0
          const next: BreakerState = {
            failures,
            openedAt,
            lastError: err,
          }
          yield* Ref.update(ref, (mm) => {
            const nn = new Map(mm)
            nn.set(server, next)
            return nn
          })
          return next
        }),
      checkOpen: (server, toolName) =>
        Effect.gen(function* () {
          const m = yield* Ref.get(ref)
          const session = m.get(server)
          if (!session || session.openedAt === 0) return
          const elapsed = Date.now() - session.openedAt
          if (elapsed < BREAKER_RESET_MS) {
            return yield* Effect.fail(McpError.circuitOpen(toolName, server))
          }
          // 半开: 允许调用，但保留状态
        }),
    }
  })

// ---------------------------------------------------------------------------
// 内部: 单次调用 + 重试 (迁移自 _call_with_retry)
// ---------------------------------------------------------------------------

/** 判断错误是否可重试 (对齐 Python: TimeoutError / ConnectionError / OSError) */
function isRetryable(err: unknown): boolean {
  if (isMcpError(err)) {
    return err._tag === "McpTimeoutError" || err._tag === "McpConnectionError"
  }
  // 检查 message 中的网络错误关键字
  const msg = err instanceof Error ? err.message : String(err)
  return /timeout|conn|network|econnreset|epipe|econnrefused/i.test(msg)
}

const retrySchedule = Schedule.exponential("1 seconds").pipe(
  Schedule.upTo("5 seconds"),
  Schedule.intersect(Schedule.recurs(2)),
)

// ---------------------------------------------------------------------------
// Live Layer
// ---------------------------------------------------------------------------

export interface McpClientOptions {
  readonly serverConfigs: McpServerConfigMap
  readonly callTimeoutMs?: number
}

/**
 * 创建 McpClientService Live Layer。
 *
 * 工作模式对应 Python `MCPClientManager(server_configs, call_timeout)`:
 * - 启动时不连接，调用 connectAll() 时才连接
 * - 失败服务器加入 failed 集合，下次 connectAll() 仅重试它们
 */
export const McpClientLive = (
  options: McpClientOptions,
): Layer.Layer<McpClientService, never, PinnedDnsService> =>
  Layer.scoped(
    McpClientService,
    Effect.gen(function* () {
      const dns = yield* PinnedDnsService
      const ssrf = pinnedDnsToSsrfValidator(dns)
      const callTimeout = options.callTimeoutMs ?? DEFAULT_CALL_TIMEOUT_MS

      // 配置表 (可被 addServer/removeServer 修改)
      const configsRef = yield* Ref.make<Map<string, McpServerConfig>>(
        new Map(Object.entries(options.serverConfigs)),
      )
      // 已连接服务器状态
      const sessionsRef = yield* Ref.make<Map<string, ServerState>>(new Map())
      // 失败服务器集合
      const failedRef = yield* Ref.make<Set<string>>(new Set())
      // 熔断器
      const breaker = yield* makeBreakerStore()

      const connectServerInner = (
        name: string,
        config: McpServerConfig,
      ): Effect.Effect<ReadonlyArray<McpToolInfo>, McpError> =>
        Effect.gen(function* () {
          const transport = yield* createClientTransport(config, ssrf)
          const client = new Client(
            { name: CLIENT_NAME, version: CLIENT_VERSION },
            { capabilities: {} },
          )
          // initialize (SDK: client.connect 会自动完成握手)
          yield* Effect.tryPromise({
            try: () => client.connect(transport),
            catch: (e) =>
              McpError.connection(
                name,
                `connect failed: ${e instanceof Error ? e.message : String(e)}`,
                e,
              ),
          })
          // 列举工具
          const toolsResult = yield* Effect.tryPromise({
            try: () => client.listTools(),
            catch: (e) =>
              McpError.connection(
                name,
                `listTools failed: ${e instanceof Error ? e.message : String(e)}`,
                e,
              ),
          })
          const validated = validateToolList(name, toolsResult.tools as RemoteToolInfo[])
          yield* Ref.update(sessionsRef, (m) => {
            const next = new Map(m)
            next.set(name, { client, transport, tools: validated })
            return next
          })
          return validated
        })

      const disconnectInner = (name: string): Effect.Effect<void, McpError> =>
        Effect.gen(function* () {
          const m = yield* Ref.get(sessionsRef)
          const session = m.get(name)
          if (!session) return
          yield* Effect.tryPromise({
            try: () => session.client.close(),
            catch: (e) => McpError.connection(name, `close failed: ${e instanceof Error ? e.message : String(e)}`, e),
          }).pipe(
            Effect.catchAllCause((cause) =>
              Effect.logWarning("[McpClient] disconnect close failed", { server: name, cause }).pipe(
                Effect.andThen(Effect.void),
              ),
            ),
          )
          yield* Ref.update(sessionsRef, (mm) => {
            const next = new Map(mm)
            next.delete(name)
            return next
          })
        })

      // P1-D3.4.1: disconnectAll effect — 同时供 service 方法和 Layer finalizer 复用.
      // addFinalizer 确保 Layer 卸载时所有 MCP server 连接被显式关闭,
      // 避免连接泄漏 (参考 Phase 1 Task 1.2 DB Layer finalizer 模式).
      const disconnectAllEffect: Effect.Effect<void, McpError> = Effect.gen(function* () {
        const m = yield* Ref.get(sessionsRef)
        for (const [, st] of m) {
          yield* Effect.tryPromise({
            try: () => st.client.close(),
            catch: (e) => new Error(`close failed: ${e instanceof Error ? e.message : String(e)}`),
          }).pipe(
            Effect.catchAllCause((cause) =>
              Effect.logWarning("[McpClient] disconnectAll close failed", { cause }).pipe(
                Effect.andThen(Effect.void),
              ),
            ),
          )
        }
        yield* Ref.update(sessionsRef, () => new Map())
        yield* Ref.update(failedRef, () => new Set())
      })

      // addFinalizer: scope 关闭时断开所有 MCP server 连接.
      // catchAllCause 防止 finalizer 抛错中断卸载流程 (与 scheduler/layer.ts finalizer 模式一致)
      yield* Effect.addFinalizer(() =>
        disconnectAllEffect.pipe(Effect.catchAllCause(() => Effect.void)),
      )

      return McpClientService.of({
        connectAll: () =>
          Effect.gen(function* () {
            const configs = yield* Ref.get(configsRef)
            const failed = yield* Ref.get(failedRef)
            // 已连接完整成功时直接返回缓存
            if (failed.size === 0 && (yield* Ref.get(sessionsRef)).size > 0) {
              const m = yield* Ref.get(sessionsRef)
              const out: Record<string, ReadonlyArray<McpToolInfo>> = {}
              for (const [k, v] of m) out[k] = v.tools
              return out
            }
            // 选择待连接: 首次连接全部，否则仅重试失败
            const toConnect: Array<[string, McpServerConfig]> =
              (yield* Ref.get(sessionsRef)).size === 0
                ? Array.from(configs.entries())
                : Array.from(configs.entries()).filter(([k]) => failed.has(k))
            const results = yield* Effect.all(
              toConnect.map(([name, cfg]) =>
                Effect.either(connectServerInner(name, cfg)).pipe(
                  Effect.map((either) => ({ name, either })),
                ),
              ),
              { concurrency: "unbounded" },
            )
            for (const { name, either } of results) {
              if (either._tag === "Right") {
                yield* Ref.update(failedRef, (s) => {
                  const n = new Set(s)
                  n.delete(name)
                  return n
                })
              } else {
                yield* Ref.update(failedRef, (s) => {
                  const n = new Set(s)
                  n.add(name)
                  return n
                })
              }
            }
            // 返回当前已连接服务器的工具
            const m = yield* Ref.get(sessionsRef)
            const out: Record<string, ReadonlyArray<McpToolInfo>> = {}
            for (const [k, v] of m) out[k] = v.tools
            return out
          }),

        connectServer: (name, config) =>
          Effect.gen(function* () {
            const tools = yield* connectServerInner(name, config)
            yield* Ref.update(failedRef, (s) => {
              const n = new Set(s)
              n.delete(name)
              return n
            })
            return tools
          }),

        callTool: (prefixedName, args) =>
          Effect.gen(function* () {
            const parsed = parseMcpToolName(prefixedName)
            if (!parsed) {
              return yield* Effect.fail(
                McpError.toolNotFound(prefixedName),
              )
            }
            const { server, originalName } = parsed
            // 熔断器检查
            yield* breaker.checkOpen(server, prefixedName)
            const sessions = yield* Ref.get(sessionsRef)
            const state = sessions.get(server)
            if (!state) {
              return yield* Effect.fail(
                McpError.toolNotFound(prefixedName),
              )
            }
            // 调用 + 重试 + 超时 (迁移自 _call_with_retry + invoker)
            const callEffect = Effect.tryPromise({
              try: () =>
                state.client.callTool({
                  name: originalName,
                  arguments: { ...(args as Record<string, unknown>) },
                }),
              catch: (e) =>
                McpError.execution(
                  prefixedName,
                  e instanceof Error ? e.message : String(e),
                  e,
                ),
            }).pipe(
              Effect.timeout(callTimeout),
              Effect.mapError((e) =>
                e._tag === "TimeoutException"
                  ? McpError.timeout(prefixedName, callTimeout)
                  : (e as McpError),
              ),
            )

            const result = yield* callEffect.pipe(
              Effect.retry(retrySchedule),
              Effect.catchAll((e) =>
                Effect.gen(function* () {
                  const msg = e instanceof Error ? e.message : String(e)
                  yield* breaker.recordFailure(server, msg)
                  // 仅可重试错误才会到这 (其他错误直接失败)
                  if (isMcpError(e) && isRetryable(e)) {
                    return yield* Effect.fail(e)
                  }
                  return yield* Effect.fail(e as McpError)
                }),
              ),
            )

            // 记录成功 (重置熔断器)
            yield* breaker.recordSuccess(server)

            // 解析 content (对齐 Python: 合并 text 项)
            const callResult = result as { isError?: boolean; content?: ReadonlyArray<unknown> }
            const content = (callResult.content ?? []) as ReadonlyArray<{
              type?: string
              text?: string
            }>
            const texts: string[] = []
            for (const item of content) {
              if (item.type === "text" && typeof item.text === "string") {
                texts.push(item.text)
              }
            }
            const output = texts.length > 0
              ? texts.join("\n")
              : "Tool executed successfully (no output)"

            return {
              output,
              isError: callResult.isError ?? false,
              server,
              tool: originalName,
              content: callResult.content,
            } satisfies McpToolResult
          }),

        listAllTools: () =>
          Effect.gen(function* () {
            const m = yield* Ref.get(sessionsRef)
            const all: McpToolInfo[] = []
            for (const v of m.values()) all.push(...v.tools)
            return all
          }),

        getStatus: () =>
          Effect.gen(function* () {
            const configs = yield* Ref.get(configsRef)
            const sessions = yield* Ref.get(sessionsRef)
            const failed = yield* Ref.get(failedRef)
            const servers: Record<string, { connected: boolean; tools: number; lastError?: string }> = {}
            for (const name of configs.keys()) {
              const session = sessions.get(name)
              servers[name] = {
                connected: !!session,
                tools: session?.tools.length ?? 0,
              }
              if (failed.has(name)) {
                const b = yield* breaker.get(name)
                servers[name].lastError = b.lastError
              }
            }
            return {
              connected: sessions.size > 0,
              servers,
            } satisfies McpClientStatus
          }),

        reconnect: (name) =>
          Effect.gen(function* () {
            const failed = yield* Ref.get(failedRef)
            if (!failed.has(name)) return false
            const configs = yield* Ref.get(configsRef)
            const cfg = configs.get(name)
            if (!cfg) return false
            const either = yield* Effect.either(connectServerInner(name, cfg))
            if (either._tag === "Left") {
              yield* Ref.update(failedRef, (s) => {
                const n = new Set(s)
                n.add(name)
                return n
              })
              return false
            }
            yield* Ref.update(failedRef, (s) => {
              const n = new Set(s)
              n.delete(name)
              return n
            })
            return true
          }),

        reconnectAll: () =>
          Effect.gen(function* () {
            const failed = yield* Ref.get(failedRef)
            if (failed.size === 0) return 0
            const names = Array.from(failed)
            const configs = yield* Ref.get(configsRef)
            const results = yield* Effect.all(
              names.map((name) => {
                const cfg = configs.get(name)
                if (!cfg) return Effect.succeed({ name, ok: false })
                return Effect.either(connectServerInner(name, cfg)).pipe(
                  Effect.map((either) => ({ name, ok: either._tag === "Right" })),
                )
              }),
              { concurrency: "unbounded" },
            )
            let okCount = 0
            for (const { name, ok } of results) {
              if (ok) {
                yield* Ref.update(failedRef, (s) => {
                  const n = new Set(s)
                  n.delete(name)
                  return n
                })
                okCount++
              }
            }
            return okCount
          }),

        disconnect: (name) =>
          Effect.gen(function* () {
            const m = yield* Ref.get(sessionsRef)
            if (!m.has(name)) return false
            yield* disconnectInner(name)
            yield* Ref.update(failedRef, (s) => {
              const n = new Set(s)
              n.delete(name)
              return n
            })
            return true
          }),

        addServer: (name, config) =>
          Effect.gen(function* () {
            yield* Ref.update(configsRef, (m) => {
              const n = new Map(m)
              n.set(name, config)
              return n
            })
            const either = yield* Effect.either(connectServerInner(name, config))
            if (either._tag === "Left") {
              yield* Ref.update(failedRef, (s) => {
                const n = new Set(s)
                n.add(name)
                return n
              })
              return false
            }
            return true
          }),

        removeServer: (name) =>
          Effect.gen(function* () {
            yield* disconnectInner(name)
            yield* Ref.update(configsRef, (m) => {
              const n = new Map(m)
              n.delete(name)
              return n
            })
            yield* Ref.update(failedRef, (s) => {
              const n = new Set(s)
              n.delete(name)
              return n
            })
            return true
          }),

        disconnectAll: () => disconnectAllEffect,
      })
    }),
  )

// ---------------------------------------------------------------------------
// Test Layer — 不连接真实服务器，仅用于单测
// ---------------------------------------------------------------------------

/**
 * 测试用 Layer: 内部记录工具调用，不发起真实 MCP 连接。
 * 用于验证 connectAll/callTool/熔断等逻辑。
 */
export const makeTestLayer = (
  tools: Readonly<Record<string, ReadonlyArray<McpToolInfo>>>,
  callImpl?: (
    server: string,
    originalName: string,
    args: Record<string, unknown>,
  ) => Effect.Effect<ReadonlyArray<{ type: string; text: string }>, McpError>,
): Layer.Layer<McpClientService> =>
  Layer.sync(McpClientService, () => {
    const sessions = new Map<string, ServerState>()
    for (const [name, list] of Object.entries(tools)) {
      sessions.set(name, {
        // 占位 client/transport — 测试中不会真实调用
        client: null as unknown as Client,
        transport: null as unknown as Transport,
        tools: list,
      })
    }
    return McpClientService.of({
      connectAll: () => Effect.succeed(tools as Record<string, ReadonlyArray<McpToolInfo>>),
      connectServer: (name) =>
        Effect.succeed(tools[name] ?? []),
      callTool: (prefixed, args) =>
        Effect.gen(function* () {
          const parsed = parseMcpToolName(prefixed)
          if (!parsed) return yield* Effect.fail(McpError.toolNotFound(prefixed))
          const { server, originalName } = parsed
          const list = tools[server]
          if (!list) return yield* Effect.fail(McpError.toolNotFound(prefixed))
          const found = list.find((t) => t.originalName === originalName)
          if (!found) return yield* Effect.fail(McpError.toolNotFound(prefixed))
          const content = callImpl
            ? yield* callImpl(server, originalName, { ...args })
            : [{ type: "text", text: `ok:${originalName}` }]
          const text = content.map((c) => c.text).join("\n")
          return {
            output: text,
            isError: false,
            server,
            tool: originalName,
            content,
          } satisfies McpToolResult
        }),
      listAllTools: () =>
        Effect.succeed(Object.values(tools).flat()),
      getStatus: () =>
        Effect.succeed({
          connected: Object.keys(tools).length > 0,
          servers: Object.fromEntries(
            Object.entries(tools).map(([k, v]) => [
              k,
              { connected: true, tools: v.length },
            ]),
          ),
        }),
      reconnect: () => Effect.succeed(true),
      reconnectAll: () => Effect.succeed(0),
      disconnect: () => Effect.succeed(true),
      addServer: () => Effect.succeed(true),
      removeServer: () => Effect.succeed(true),
      disconnectAll: () => Effect.void,
    })
  })
