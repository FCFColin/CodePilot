/**
 * LSP Manager 内部类型与常量（从 manager.ts 拆分）。
 *
 * 仅模块内部使用：ServerHandle 运行时句柄、LspManagerOptions 装配参数、
 * 请求/握手超时常量。外部公开 API 由 `./index.ts` 统一 re-export。
 */
import type { ChildProcess } from "node:child_process"
import type { LspServerConfig } from "../types"

// ============================================================================
// 单个 LSP server 进程的运行时句柄
// ============================================================================

/** 单个 LSP server 进程的运行时句柄（导出供 Service 接口类型引用）。 */
export interface ServerHandle {
  /** server 配置。 */
  readonly config: LspServerConfig
  /** 子进程。 */
  readonly child: ChildProcess
  /** 已打开文件 URI → 版本号（didOpen 跟踪）。 */
  readonly openFiles: Map<string, number>
  /** 下一个 JSON-RPC 请求 id。 */
  nextId: number
  /** 待处理请求：id → { resolve, reject, timeoutId }。 */
  readonly pending: Map<
    number,
    {
      resolve: (v: unknown) => void
      reject: (e: unknown) => void
      timeoutId: NodeJS.Timeout
    }
  >
  /** 接收缓冲区（用于 Content-Length 分帧解析）。 */
  buffer: string
  /** 是否已完成 initialize 握手。 */
  initialized: boolean
  /** server 是否已关闭（避免 finalizer 重复 kill）。 */
  closed: boolean
}

// ============================================================================
// 超时常量
// ============================================================================

/** 请求超时（毫秒）。Task 要求 30s。 */
export const REQUEST_TIMEOUT_MS = 30_000

/** LSP initialize 请求超时（server 启动较慢，给 60s）。 */
export const INITIALIZE_TIMEOUT_MS = 60_000

// ============================================================================
// LspManagerLive 装配参数
// ============================================================================

export interface LspManagerOptions {
  /** 额外/覆盖的 server 配置（与默认配置合并，按 languageId 去重）。 */
  readonly extraConfigs?: ReadonlyArray<LspServerConfig>
  /** 工作区根目录（默认 process.cwd()）。 */
  readonly workspaceRoot?: string
}
