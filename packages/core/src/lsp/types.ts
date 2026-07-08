// @codepilot/core — lsp 子模块类型定义
// 对应 Python: src/codepilot/lsp/manager.py(LSPDiagnostic / LSPLocation / _LANGUAGE_MAP / _REQUEST_TIMEOUT)
// 全盘 Effect-TS (ADR-024): Schema.TaggedErrorClass + readonly interface + 常量
//
// 设计要点：
// - LSP 集成范式转换（🟡 重新设计）：Python 通过 multilspy 同步阻塞调用 +
//   run_in_executor 转异步；TS 改为 Effect Effect.async + 动态注入的
//   LspBackend（Context.Tag），默认 LspDegradedLive 始终降级。
// - 语言→扩展名映射保留为常量 LANGUAGE_MAP，方向为 ext→language（与 Python 一致）。
// - 诊断管理（update / getNew）保留 Python 增量 diff 语义（line + column + message 三元组）。

import { Schema, Effect } from "effect"

// ============================================================================
// 常量（对应 Python _LANGUAGE_MAP / _REQUEST_TIMEOUT）
// ============================================================================

/** LSP 请求默认超时（毫秒，对应 Python _REQUEST_TIMEOUT=30s）。 */
export const DEFAULT_LSP_REQUEST_TIMEOUT_MS = 30_000

/** 文件扩展名 → multilspy 语言名映射（对应 Python _LANGUAGE_MAP）。 */
export const LANGUAGE_MAP: Readonly<Record<string, string>> = {
  ".py": "python",
  ".js": "javascript",
  ".ts": "typescript",
  ".jsx": "javascript",
  ".tsx": "typescript",
  ".go": "go",
  ".rs": "rust",
  ".java": "java",
  ".c": "c",
  ".cpp": "cpp",
  ".cs": "csharp",
  ".rb": "ruby",
} as const

// ============================================================================
// 数据模型（对应 Python LSPDiagnostic / LSPLocation）
// ============================================================================

/** LSP 诊断严重级别（对应 LSP 1=Error / 2=Warning / 3=Information / 4=Hint）。 */
export type DiagnosticSeverity = "error" | "warning" | "information" | "hint"

/** LSP 诊断信息（对应 Python LSPDiagnostic）。 */
export interface LSPDiagnostic {
  readonly filePath: string
  readonly line: number
  readonly column: number
  readonly severity: DiagnosticSeverity
  readonly source: string
  readonly message: string
}

/** LSP 位置信息（对应 Python LSPLocation，用于 goto_definition / references 结果）。 */
export interface LSPLocation {
  readonly filePath: string
  readonly line: number
  readonly column: number
  readonly endLine: number
  readonly endColumn: number
}

/** LSP 工作区符号信息（对应 Python workspace_symbols 返回的字典结构）。 */
export interface LSPSymbol {
  readonly name: string
  readonly kind: number
  readonly filePath: string
  readonly line: number
  readonly column: number
}

/** LSP Hover 内容（对应 Python hover 返回值，规范化为 markdown 字符串）。 */
export interface LSPHover {
  readonly content: string
  readonly format: "markdown" | "plaintext"
}

// ============================================================================
// 错误类型
// ============================================================================

export class LspError extends Schema.TaggedError<LspError>()("LspError", {
  message: Schema.String,
  operation: Schema.optional(Schema.String),
  cause: Schema.optional(Schema.Unknown),
}) {}

/** LSP 功能未启用时的降级错误（可用 `_tag === "LspUnavailableError"` 区分）。 */
export class LspUnavailableError extends Schema.TaggedError<LspUnavailableError>()("LspUnavailableError", {
  message: Schema.String,
  operation: Schema.optional(Schema.String),
}) {}

// ============================================================================
// 后端接口：LspBackend（抽象 LSP 客户端，便于注入测试 Mock / 实际实现）
// ============================================================================

/**
 * LSP 后端契约（抽象 multilspy 的 SyncLanguageServer 调用）。
 *
 * 实现方需将文件路径解析为绝对路径并执行实际 LSP 请求。
 * 任一方法抛错视为该操作失败，由 service 层 catch 并转 LspError。
 *
 * 注意：与 Python 不同，TS 不内置 multilspy 集成；调用方需通过 provide
 * 自定义 LspBackendLive（如 vscode-languageclient / ts-mcp-lsp 等适配）。
 */
export interface LspBackend {
  /** 后端可用性（对应 Python LSPManager.available）。 */
  readonly available: boolean
  /** 跳转到定义（对应 server.request_definition）。 */
  readonly gotoDefinition: (
    absPath: string,
    line: number,
    column: number,
  ) => Effect.Effect<ReadonlyArray<LSPLocation>, LspError>
  /** 悬停信息（对应 server.request_hover）。 */
  readonly hover: (
    absPath: string,
    line: number,
    column: number,
  ) => Effect.Effect<LSPHover | null, LspError>
  /** 查找引用（对应 server.request_references）。 */
  readonly findReferences: (
    absPath: string,
    line: number,
    column: number,
  ) => Effect.Effect<ReadonlyArray<LSPLocation>, LspError>
  /** 工作区符号搜索（对应 server.request_workspace_symbol）。 */
  readonly workspaceSymbols: (
    query: string,
  ) => Effect.Effect<ReadonlyArray<LSPSymbol>, LspError>
  /** 关闭后端（对应 server.stop）。 */
  readonly shutdown: () => Effect.Effect<void, LspError>
}
