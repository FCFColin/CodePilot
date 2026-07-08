// sidecar-client.ts - Sidecar 客户端 (utilityProcess IPC, T5.3 / #24)
//
// 设计:
// - 使用 Electron `utilityProcess.fork` 启动 sidecar 子进程 (Node 26+)
// - 通过父子进程原生 IPC (postMessage / on('message')) 通信, 替代 HTTP + Basic Auth
// - 自定义 RPC 协议: { id, method, params } / { id, ok, result, error }
// - 父子进程信任关系, 无需 Basic Auth (utilityProcess 自带进程级隔离)
//
// 替代方案 (未采纳): HTTP + Basic Auth
// - 需 sidecar 启动 HTTP server + 中间件, 复杂度高
// - 需端口分配 + 凭证管理, TOCTOU 风险
// - 与 IPC 功能等价但代码量 ~3x
//
// 参考:
// - audit-v2-report.md #24 (P1 严重, HTTP+Basic Auth 未接入)
// - audit-v2-evidence.md §G.3 G.3-P1-03
// - ADR-022 (Bun+Node 双栈) / ADR-026 (Electron 桌面壳)
// - Electron 42 utilityProcess API: https://www.electronjs.org/docs/latest/api/utility-process

import { randomUUID } from "node:crypto"
import { existsSync } from "node:fs"

// ---------------------------------------------------------------------------
// RPC 协议 (父子进程共享)
// ---------------------------------------------------------------------------

/** Sidecar 进程状态 */
export type SidecarStatus = "pending" | "starting" | "running" | "stopped" | "crashed"

/** 主进程 → sidecar: RPC 请求 */
export interface SidecarRequest {
  readonly id: string
  readonly method: string
  readonly params?: unknown
}

/** sidecar → 主进程: RPC 响应 */
export interface SidecarResponse {
  readonly id: string
  readonly ok: boolean
  readonly result?: unknown
  readonly error?: string
}

/** sidecar → 主进程: 事件通知 (非 RPC) */
export interface SidecarEvent {
  readonly event: string
  readonly payload?: unknown
}

/**
 * sidecar → 主进程: 已知事件名 (P1-2.1 新增 agent:* 事件)。
 *
 * SidecarEvent.event 为宽泛 string 以保持向后兼容; 此联合类型列出 sidecar
 * 当前会发送的所有事件名, 供 P1-2.2/P1-2.3 (main.ts/preload.ts) 类型收紧参考。
 */
export type SidecarEventName =
  | "ready" // sidecar 启动完成 (payload: { pid, time })
  | "error" // sidecar 致命错误 (payload: { message, stack? })
  | "agent:delta" // P1-2.1: AgentEvent 流式事件 (payload: AgentEvent)
  | "agent:end" // P1-2.1: AgentEvent 流结束 (无 payload)
  | "agent:error" // P1-2.1: AgentLoop 错误 (payload: { message: string })

/** sidecar → 主进程: 消息类型判别 */
export type SidecarMessage = SidecarResponse | SidecarEvent

// ---------------------------------------------------------------------------
// SidecarClient 接口
// ---------------------------------------------------------------------------

/**
 * Sidecar 客户端接口.
 *
 * 主进程通过此接口与 sidecar 子进程通信.
 * 实现: utilityProcess.fork + parentPort.postMessage/expectMessage.
 */
export interface SidecarClient {
  /** 启动 sidecar 子进程 */
  start(): Promise<void>
  /** 发送 RPC 请求并等待响应 (超时由 options.requestTimeoutMs 控制) */
  request<T = unknown>(method: string, params?: unknown): Promise<T>
  /** 查询当前状态 */
  getStatus(): SidecarStatus
  /** 停止 sidecar 子进程 */
  stop(): Promise<void>
  /** 监听状态变更 */
  onStatusChange(callback: (status: SidecarStatus) => void): () => void
  /** 监听 sidecar 主动事件 (如 'ready' / 'log') */
  onEvent(callback: (event: SidecarEvent) => void): () => void
}

// ---------------------------------------------------------------------------
// SidecarClient 配置
// ---------------------------------------------------------------------------

export interface SidecarClientOptions {
  /** sidecar 入口脚本绝对路径 (utilityProcess.fork 的 modulePath) */
  readonly entryPath: string
  /** 启动超时 (毫秒, 默认 5000) */
  readonly startTimeoutMs?: number
  /** 单次 RPC 请求超时 (毫秒, 默认 30000) */
  readonly requestTimeoutMs?: number
  /** Node 启动参数 (如 ['--experimental-ffi']) */
  readonly nodeArgs?: string[]
  /** 环境变量 (覆盖主进程 env) */
  readonly env?: NodeJS.ProcessEnv
  /** utilityProcess.fork 工厂 (注入便于测试; 默认使用 electron utilityProcess) */
  readonly forkImpl?: UtilityProcessFork
}

/**
 * utilityProcess.fork 抽象接口 (便于测试注入 mock).
 *
 * 真实实现: Electron `utilityProcess.fork(modulePath, args, options)`.
 * 返回子进程句柄, 持有 postMessage / on('message') / on('exit') / kill 方法.
 */
export interface UtilityProcessFork {
  (
    modulePath: string,
    args?: string[],
    options?: { env?: NodeJS.ProcessEnv; serviceName?: string },
  ): UtilityProcessChild
}

/** utilityProcess 子进程句柄抽象 (便于测试注入 mock) */
export interface UtilityProcessChild {
  /** 发送消息到子进程 */
  postMessage(message: unknown): void
  /** 监听子进程消息 */
  on(event: "message", listener: (message: unknown) => void): this
  /** 监听子进程退出 */
  on(event: "exit", listener: (code: number) => void): this
  /** 终止子进程 */
  kill(): boolean
  /** 子进程 PID (启动后可用) */
  pid?: number
}

// ---------------------------------------------------------------------------
// 纯逻辑: RPC 调度器 (无 electron 依赖, 便于测试)
// ---------------------------------------------------------------------------

/**
 * RPC 调度器: 维护待处理请求映射, 匹配响应, 处理超时.
 * 与 SidecarClient 实现解耦, 便于测试纯逻辑.
 */
export interface RpcDispatcher {
  /** 创建并发送一个新请求 (返回 promise + 控制句柄) */
  dispatch(method: string, params?: unknown): RpcPending
  /** 处理收到的消息 (响应或事件) */
  handleMessage(message: unknown): SidecarEvent | null
  /** 取消所有待处理请求 (进程崩溃时调用) */
  rejectAll(error: string): void
  /** 当前待处理请求数 */
  pendingCount(): number
}

export interface RpcPending {
  readonly id: string
  readonly promise: Promise<unknown>
  /** 取消该请求 (超时或主动取消) */
  cancel(error: string): void
}

export function createRpcDispatcher(requestTimeoutMs: number): RpcDispatcher {
  const pending = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>()

  return {
    dispatch(method, params) {
      const id = randomUUID()
      const request: SidecarRequest = { id, method, params }
      let timer: NodeJS.Timeout | undefined
      const promise = new Promise<unknown>((resolve, reject) => {
        timer = setTimeout(() => {
          if (pending.has(id)) {
            pending.delete(id)
            reject(new Error(`sidecar request timeout: method=${method} id=${id} after ${requestTimeoutMs}ms`))
          }
        }, requestTimeoutMs)
        pending.set(id, { resolve, reject, timer })
      })
      // pending.set 在 promise executor 内执行, 此时 timer 已赋值
      void timer
      return {
        id,
        promise,
        cancel(error) {
          const entry = pending.get(id)
          if (entry) {
            clearTimeout(entry.timer)
            pending.delete(id)
            entry.reject(new Error(error))
          }
        },
      }
    },

    handleMessage(message) {
      if (typeof message !== "object" || message === null) return null
      const msg = message as { id?: unknown; ok?: unknown; event?: unknown }
      // 响应消息 (含 id 字段)
      if (typeof msg.id === "string") {
        const entry = pending.get(msg.id)
        if (entry) {
          clearTimeout(entry.timer)
          pending.delete(msg.id)
          if (msg.ok === true) {
            entry.resolve((message as SidecarResponse).result)
          } else {
            entry.reject(new Error((message as SidecarResponse).error ?? "sidecar request failed"))
          }
        }
        return null
      }
      // 事件消息 (含 event 字段)
      if (typeof msg.event === "string") {
        return message as SidecarEvent
      }
      return null
    },

    rejectAll(error) {
      for (const [id, entry] of pending) {
        clearTimeout(entry.timer)
        entry.reject(new Error(error))
      }
      pending.clear()
    },

    pendingCount() {
      return pending.size
    },
  }
}

// ---------------------------------------------------------------------------
// SidecarClient 实现
// ---------------------------------------------------------------------------

/**
 * 创建 SidecarClient 实例.
 *
 * 默认使用 Electron `utilityProcess.fork` 启动 sidecar;
 * 测试时可通过 `options.forkImpl` 注入 mock.
 */
export function createSidecarClient(options: SidecarClientOptions): SidecarClient {
  const startTimeoutMs = options.startTimeoutMs ?? 5000
  const requestTimeoutMs = options.requestTimeoutMs ?? 30_000
  const entryPath = options.entryPath

  let status: SidecarStatus = "pending"
  let child: UtilityProcessChild | null = null
  let startReject: ((e: Error) => void) | null = null
  let startTimer: NodeJS.Timeout | undefined
  const statusListeners = new Set<(s: SidecarStatus) => void>()
  const eventListeners = new Set<(e: SidecarEvent) => void>()
  const dispatcher = createRpcDispatcher(requestTimeoutMs)

  // 入口路径校验 (utilityProcess.fork 要求绝对路径且文件存在)
  if (!entryPath || !existsSync(entryPath)) {
    throw new Error(`sidecar entry not found: ${entryPath}`)
  }

  const setStatus = (next: SidecarStatus) => {
    if (status === next) return
    status = next
    for (const cb of statusListeners) {
      try {
        cb(next)
      } catch (err) {
        console.error("[sidecar-client] status listener error", err)
      }
    }
  }

  const handleEvent = (event: SidecarEvent) => {
    if (event.event === "ready" && status === "starting") {
      if (startTimer) {
        clearTimeout(startTimer)
        startTimer = undefined
      }
      startReject = null
      setStatus("running")
    }
    for (const cb of eventListeners) {
      try {
        cb(event)
      } catch (err) {
        console.error("[sidecar-client] event listener error", err)
      }
    }
  }

  return {
    async start() {
      if (status === "running" || status === "starting") return
      if (!options.forkImpl) {
        // 延迟加载 electron, 避免测试环境崩溃
        // CJS 模式下 import("electron") 返回 ESM 命名空间, 实际模块在 .default
        const electronModule = await import("electron")
        const electron = (electronModule as { default?: typeof import("electron") }).default ?? electronModule
        const forkImpl: UtilityProcessFork = (modulePath, args, opts) =>
          electron.utilityProcess.fork(modulePath, args, {
            env: opts?.env,
            serviceName: opts?.serviceName ?? "codepilot-sidecar",
          })
        return startWithFork(forkImpl)
      }
      return startWithFork(options.forkImpl)
    },

    async request<T>(method: string, params?: unknown): Promise<T> {
      if (status !== "running" || !child) {
        throw new Error(`sidecar not running (status=${status}), cannot request: ${method}`)
      }
      const pending = dispatcher.dispatch(method, params)
      child.postMessage({ id: pending.id, method, params } satisfies SidecarRequest)
      return (await pending.promise) as T
    },

    getStatus() {
      return status
    },

    async stop() {
      if (child) {
        try {
          child.kill()
        } catch (err) {
          console.error("[sidecar-client] kill error", err)
        }
        child = null
      }
      dispatcher.rejectAll("sidecar stopped")
      setStatus("stopped")
    },

    onStatusChange(callback) {
      statusListeners.add(callback)
      return () => statusListeners.delete(callback)
    },

    onEvent(callback) {
      eventListeners.add(callback)
      return () => eventListeners.delete(callback)
    },
  }

  function startWithFork(forkImpl: UtilityProcessFork): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      setStatus("starting")
      startReject = reject
      startTimer = setTimeout(() => {
        if (status === "starting") {
          const err = new Error(`sidecar startup timeout after ${startTimeoutMs}ms`)
          if (child) {
            try {
              child.kill()
            } catch {}
            child = null
          }
          // 先 reject (携带 timeout 信息), 再 setStatus (onReady 的 reject 成为 no-op)
          reject(err)
          setStatus("crashed")
        }
      }, startTimeoutMs)

      try {
        child = forkImpl(entryPath, options.nodeArgs ?? [], {
          env: options.env ?? process.env,
          serviceName: "codepilot-sidecar",
        })
      } catch (err) {
        clearTimeout(startTimer)
        startTimer = undefined
        setStatus("crashed")
        reject(err instanceof Error ? err : new Error(String(err)))
        return
      }

      child.on("message", (message: unknown) => {
        const event = dispatcher.handleMessage(message)
        if (event) handleEvent(event)
      })

      child.on("exit", (code: number) => {
        dispatcher.rejectAll(`sidecar exited with code ${code}`)
        if (startTimer) {
          clearTimeout(startTimer)
          startTimer = undefined
        }
        if (startReject) {
          startReject(new Error(`sidecar exited before ready signal (code=${code})`))
          startReject = null
        }
        // stop() 已设置 "stopped" 时保留; 否则异常退出 → "crashed"
        setStatus(status === "stopped" ? "stopped" : "crashed")
      })

      // ready 事件由 sidecar-entry.ts 在初始化完成后 postMessage('ready')
      // 在 startWithFork resolve 前, statusListeners 已注册回调,
      // 但 starting → running 的转换通过 handleEvent('ready') 触发,
      // 此时 startPromise 才 resolve.
      // 为避免 race condition, 监听一次 status 变化
      const onReady = (s: SidecarStatus) => {
        if (s === "running") {
          resolve()
        } else if (s === "crashed" || s === "stopped") {
          reject(new Error(`sidecar failed to start (status=${s})`))
        }
      }
      statusListeners.add(onReady)
      // 如果已经处于 starting 状态, 监听器已注册; 一次触发后移除
      const removeOnReady = () => statusListeners.delete(onReady)
      const wrap = (s: SidecarStatus) => {
        if (s === "running" || s === "crashed" || s === "stopped") {
          removeOnReady()
        }
      }
      statusListeners.add(wrap)
    })
  }
}

// ---------------------------------------------------------------------------
// 导出便捷工厂 (主进程使用, 默认绑定 sidecar-entry 路径)
// ---------------------------------------------------------------------------

/**
 * 创建默认 SidecarClient (主进程使用).
 * @param entryPath sidecar-entry.js 绝对路径 (通常为构建产物路径)
 * @param extraOptions 额外配置 (env / 超时 / forkImpl)
 */
export function createDefaultSidecarClient(
  entryPath: string,
  extraOptions?: Partial<Omit<SidecarClientOptions, "entryPath">>,
): SidecarClient {
  return createSidecarClient({ entryPath, ...extraOptions })
}

// ---------------------------------------------------------------------------
// HTTP-style 适配层 (T5.4 main.ts 期望 API, 底层用 IPC 通信)
// ---------------------------------------------------------------------------
// T5.4 并行任务在 main.ts 中引入了 HTTP-style callSidecar('/sessions') API,
// 本适配层将这些 HTTP 调用转换为 RPC method 调用, 通过 utilityProcess IPC 通信.
// 这样 T5.4 的 main.ts 修改保持不变, T5.3 的 IPC 通信通道实现完成.

/** Sidecar 未就绪错误 (T5.4 期望) */
export class SidecarNotReadyError extends Error {
  constructor(message = "sidecar not ready") {
    super(message)
    this.name = "SidecarNotReadyError"
  }
}

/** Sidecar endpoint 状态 (IPC 模式下 port/password 始终 null) */
export interface SidecarEndpoint {
  port: number | null
  password: string | null
}

/** callSidecar 请求选项 (HTTP-style) */
export interface CallSidecarOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"
  body?: unknown
}

// 全局状态 (主进程持有, 通过 setSidecarClient 注入)
let globalSidecarClient: SidecarClient | null = null
let globalSidecarEndpoint: SidecarEndpoint = { port: null, password: null }

/**
 * 注入 SidecarClient 实例 (主进程启动 sidecar 后调用).
 * @param client SidecarClient 实例 (null 表示清除)
 */
export function setSidecarClient(client: SidecarClient | null): void {
  globalSidecarClient = client
  if (client === null) {
    globalSidecarEndpoint = { port: null, password: null }
  } else {
    // IPC 模式无 HTTP endpoint, 使用占位值表示 "已就绪"
    // port = 0 表示 IPC 直连 (无 HTTP 端口), 与 null (未就绪) 区分
    globalSidecarEndpoint = { port: 0, password: null }
  }
}

/**
 * 查询 sidecar 是否就绪 (T5.4 期望 API).
 * IPC 模式: globalSidecarClient !== null && status === "running"
 */
export function isSidecarReady(): boolean {
  return globalSidecarClient !== null && globalSidecarClient.getStatus() === "running"
}

/**
 * 获取 sidecar endpoint (T5.4 期望 API).
 * IPC 模式下 port=0 表示已就绪 (IPC 直连), null 表示未就绪.
 */
export function getSidecarEndpoint(): SidecarEndpoint {
  return { ...globalSidecarEndpoint }
}

/**
 * 设置 sidecar endpoint (T5.2/T5.4 期望 API).
 * IPC 模式下此函数为空操作 (endpoint 由 setSidecarClient 管理).
 */
export function setSidecarEndpoint(port: number, password: string | null): void {
  // IPC 模式: 忽略 HTTP endpoint 设置; 仅在 sidecar-client 未注入时记录状态
  if (globalSidecarClient === null) {
    globalSidecarEndpoint = { port, password }
  }
  // sidecar-client 已注入时, endpoint 由 setSidecarClient 管理, 此处无操作
}

/**
 * 设置 sidecar 进程句柄 (T5.2 期望 API).
 * IPC 模式下进程生命周期由 SidecarClient 管理, 此函数为空操作.
 */
export function setSidecarProcess(_proc: unknown): void {
  // IPC 模式: 进程由 SidecarClient 内部管理, 无需外部注入
  void _proc
}

/**
 * 清除 sidecar endpoint 状态 (T5.4 期望 API).
 * 用于 sidecar 启动前的初始状态.
 */
export function clearSidecarEndpoint(): void {
  globalSidecarClient = null
  globalSidecarEndpoint = { port: null, password: null }
}

/**
 * 停止 sidecar (T5.4 kill-sidecar handler 期望 API).
 * 委托给 SidecarClient.stop(), 返回结果摘要.
 */
export function killSidecar(): { killed: boolean; reason?: string } {
  if (!globalSidecarClient) {
    return { killed: false, reason: "sidecar client not initialized" }
  }
  // 异步调用 stop(), 但同步返回 (主进程 ipcMain.handle 不 await 此函数)
  void globalSidecarClient.stop().catch((err) => {
    console.error("[sidecar-client] kill error", err)
  })
  return { killed: true }
}

/**
 * 通过 sidecar 调用业务 API (T5.4 期望 HTTP-style API).
 *
 * 将 HTTP path + method 转换为 RPC method, 通过 utilityProcess IPC 发送.
 * sidecar 未就绪时抛 SidecarNotReadyError.
 *
 * @param path HTTP 路径 (如 '/sessions', '/sessions/abc', '/config?key=foo')
 * @param opts 请求选项 (method + body)
 * @returns sidecar 返回的结果
 */
export async function callSidecar<T = unknown>(
  path: string,
  opts: CallSidecarOptions = {},
): Promise<T> {
  if (!isSidecarReady()) {
    throw new SidecarNotReadyError(`sidecar not ready (path=${path})`)
  }
  const method = opts.method ?? "GET"
  const rpcMethod = httpPathToRpcMethod(path, method)
  if (!rpcMethod) {
    throw new Error(`callSidecar: unsupported path/method: ${method} ${path}`)
  }
  const params = opts.body ?? extractQueryParams(path)
  return globalSidecarClient!.request<T>(rpcMethod, params)
}

// ---------------------------------------------------------------------------
// HTTP path → RPC method 转换 (内部辅助)
// ---------------------------------------------------------------------------

/**
 * 将 HTTP path + method 转换为 RPC method.
 *
 * 支持的映射 (与 sidecar-entry.ts handlers 对齐):
 * - GET    /sessions          → session:list
 * - POST   /sessions          → session:create
 * - DELETE /sessions/:id      → session:delete
 * - PATCH  /sessions/:id      → session:update
 * - GET    /config            → config:get
 * - PUT    /config            → config:set
 * - POST   /config/reset      → config:reset
 * - GET    /providers         → provider:list
 * - POST   /providers/:id/test → provider:test
 * - PUT    /providers/default → provider:set-default
 * - GET    /tools             → tool:list
 * - POST   /llm/complete      → llm:complete
 * - POST   /agent/run         → agent:run  (P1-2.2: 流式 AI 回复)
 */
function httpPathToRpcMethod(path: string, method: string): string | null {
  // 移除 query string
  const cleanPath = path.split("?")[0]
  const segments = cleanPath.split("/").filter(Boolean)

  // /sessions
  if (segments.length === 1 && segments[0] === "sessions") {
    if (method === "GET") return "session:list"
    if (method === "POST") return "session:create"
    return null
  }
  // /sessions/:id
  if (segments.length === 2 && segments[0] === "sessions") {
    if (method === "DELETE") return "session:delete"
    if (method === "PATCH") return "session:update"
    return null
  }
  // /config
  if (segments.length === 1 && segments[0] === "config") {
    if (method === "GET") return "config:get"
    if (method === "PUT") return "config:set"
    return null
  }
  // /config/reset
  if (segments.length === 2 && segments[0] === "config" && segments[1] === "reset") {
    if (method === "POST") return "config:reset"
    return null
  }
  // /providers
  if (segments.length === 1 && segments[0] === "providers") {
    if (method === "GET") return "provider:list"
    return null
  }
  // /providers/default
  if (segments.length === 2 && segments[0] === "providers" && segments[1] === "default") {
    if (method === "PUT") return "provider:set-default"
    return null
  }
  // /providers/:id/test
  if (segments.length === 3 && segments[0] === "providers" && segments[2] === "test") {
    if (method === "POST") return "provider:test"
    return null
  }
  // /tools
  if (segments.length === 1 && segments[0] === "tools") {
    if (method === "GET") return "tool:list"
    return null
  }
  // /llm/complete
  if (segments.length === 2 && segments[0] === "llm" && segments[1] === "complete") {
    if (method === "POST") return "llm:complete"
    return null
  }
  // /agent/run (P1-2.2: 流式 AI 回复, sidecar 立即返回 streamStarted, 事件通过 onEvent 推送)
  if (segments.length === 2 && segments[0] === "agent" && segments[1] === "run") {
    if (method === "POST") return "agent:run"
    return null
  }
  return null
}

/**
 * 从 path 中提取 query params (用于 GET 请求的参数传递).
 * 例如 /config?key=foo → "foo"
 */
function extractQueryParams(path: string): unknown {
  const queryIndex = path.indexOf("?")
  if (queryIndex === -1) return undefined
  const query = path.slice(queryIndex + 1)
  const params: Record<string, string> = {}
  for (const pair of query.split("&")) {
    const [key, value] = pair.split("=")
    if (key) params[decodeURIComponent(key)] = value ? decodeURIComponent(value) : ""
  }
  // /config?key=foo → 返回 "foo" (config:get 期望 string | undefined)
  if (Object.keys(params).length === 1 && params.key) {
    return params.key
  }
  return Object.keys(params).length > 0 ? params : undefined
}
