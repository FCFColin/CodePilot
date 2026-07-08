// Node sidecar 接口类型定义（T0.6.4 接口预留）
// ADR-022 Option 3: Bun+Node 双栈——Bun 主进程 + Node 26+ sidecar 承载 FFI
// ADR-023 降级策略: sidecar 为完整 FFI 路径的实现载体（待后续实现）
//
// 注意: 本文件仅预留接口和类型定义,不包含实现。
// 完整 sidecar 实现待 T1.K.1 / T0.6.2 后续阶段落地。

// ---------------------------------------------------------------------------
// Sidecar 生命周期
// ---------------------------------------------------------------------------

/** Sidecar 进程状态 */
export type SidecarStatus = "pending" | "starting" | "running" | "stopped" | "crashed"

/** Sidecar 启动配置 */
export interface SidecarConfig {
  /** Node 可执行文件路径（默认从 process.env.PATH 解析） */
  readonly nodePath?: string
  /** Node 启动参数（默认含 --experimental-ffi，ADR-023 §1） */
  readonly nodeArgs?: string[]
  /** sidecar 脚本入口路径 */
  readonly entryPath: string
  /** 通信协议（stdin/stdout pipe 或 IPC 或 HTTP socket） */
  readonly transport: SidecarTransport
  /** 启动超时（毫秒，默认 5000） */
  readonly startTimeoutMs?: number
}

// ---------------------------------------------------------------------------
// 通信协议
// ---------------------------------------------------------------------------

/** sidecar 通信方式（ADR-022 Option 3 劣势: 需设计通信协议） */
export type SidecarTransport = "pipe" | "ipc" | "socket"

/** sidecar 请求消息（主进程 → sidecar） */
export interface SidecarRequest {
  readonly id: string
  readonly method: SidecarMethod
  readonly params?: unknown
}

/** sidecar 响应消息（sidecar → 主进程） */
export interface SidecarResponse {
  readonly id: string
  readonly ok: boolean
  readonly result?: unknown
  readonly error?: string
}

/** sidecar 支持的 FFI 方法（对应 OpenTUI 渲染调用） */
export type SidecarMethod =
  | "renderer.create"
  | "renderer.render"
  | "renderer.destroy"
  | "renderer.setTerminalTitle"
  | "renderer.clearScreen"
  | "renderer.toggleDebugOverlay"
  | "ping"

// ---------------------------------------------------------------------------
// Sidecar 客户端接口（主进程侧持有）
// ---------------------------------------------------------------------------

/**
 * Node sidecar 客户端接口。
 *
 * 主进程（Bun）通过此接口与 Node 26+ 子进程通信,
 * 由子进程承载 node:ffi 调用 OpenTUI Zig dylib（ADR-022 Option 3）。
 *
 * 待后续实现:
 * - utilityProcess.fork 或 child_process.spawn 启动 Node 子进程
 * - 通信协议序列化/反序列化
 * - 进程生命周期管理（崩溃重启）
 */
export interface SidecarClient {
  /** 启动 sidecar 子进程 */
  start(config: SidecarConfig): Promise<void>
  /** 发送请求并等待响应 */
  request(method: SidecarMethod, params?: unknown): Promise<unknown>
  /** 查询当前状态 */
  getStatus(): SidecarStatus
  /** 停止 sidecar 子进程 */
  stop(): Promise<void>
  /** 监听状态变更 */
  onStatusChange(callback: (status: SidecarStatus) => void): () => void
}

// ---------------------------------------------------------------------------
// 工厂接口（待实现）
// ---------------------------------------------------------------------------

/**
 * 创建 sidecar 客户端的工厂函数接口。
 * 实现待 T1.K.1 落地（utilityProcess.fork + IPC 协议）。
 */
export interface SidecarClientFactory {
  create(): SidecarClient
}
