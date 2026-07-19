/**
 * LSP 模块类型定义（Task P0-3）。
 *
 * 设计决策：
 * - 不引入 `vscode-languageserver-protocol` 运行时依赖（避免 bundle size 增加 +
 *   拉入 vscode-jsonrpc 等传递依赖）。仅手写 LSP 协议必需的最小 interface 集合，
 *   与 LSP Specification 3.17 对齐。所有类型仅用于静态检查，无运行时逻辑。
 * - LspError 用 Schema.TaggedError（AGENTS.md 约束）。
 *
 * 引用规范：https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/
 */
import { Schema } from "effect"

// ============================================================================
// LSP 协议基础类型（与 vscode-languageserver-types 对齐的最小子集）
// ============================================================================

/** 0-based 行/字符位置（LSP 协议规定）。 */
export interface Position {
  readonly line: number
  readonly character: number
}

/** 半开区间范围 [start, end)。 */
export interface Range {
  readonly start: Position
  readonly end: Position
}

/** 文档 URI（通常为 file:// URL）。 */
export interface TextDocumentIdentifier {
  readonly uri: string
}

/** 文档 + 版本（didOpen/didChange 用）。 */
export interface VersionedTextDocumentIdentifier {
  readonly uri: string
  readonly version: number
}

/** didOpen 文本文档参数。 */
export interface TextDocumentItem {
  readonly uri: string
  readonly languageId: string
  readonly version: number
  readonly text: string
}

/** 文档位置参数（definition/hover/references 等共用）。 */
export interface TextDocumentPositionParams {
  readonly textDocument: TextDocumentIdentifier
  readonly position: Position
}

/** findReferences 上下文。 */
export interface ReferenceContext {
  readonly includeDeclaration: boolean
}

// ============================================================================
// LSP 结果类型
// ============================================================================

/** 位置：URI + 范围。 */
export interface Location {
  readonly uri: string
  readonly range: Range
}

/** 定义跳转备选格式（LocationLink），server capabilities declaration 后用。 */
export interface LocationLink {
  readonly originSelectionRange?: Range
  readonly targetUri: string
  readonly targetRange: Range
  readonly targetSelectionRange: Range
}

/** MarkupContent（hover/documentation 通用）。 */
export interface MarkupContent {
  readonly kind: "plaintext" | "markdown"
  readonly value: string
}

/** MarkedString（旧版 hover 格式，仍兼容）。 */
export type MarkedString = string | { readonly language: string; readonly value: string }

/** Hover 结果。 */
export interface Hover {
  readonly contents: MarkupContent | MarkedString | MarkedString[]
  readonly range?: Range
}

/** SymbolKind 枚举（LSP 3.17）。 */
export enum SymbolKind {
  File = 1,
  Module = 2,
  Namespace = 3,
  Package = 4,
  Class = 5,
  Method = 6,
  Property = 7,
  Field = 8,
  Constructor = 9,
  Enum = 10,
  Interface = 11,
  Function = 12,
  Variable = 13,
  Constant = 14,
  String = 15,
  Number = 16,
  Boolean = 17,
  Array = 18,
  Object = 19,
  Key = 20,
  Null = 21,
  EnumMember = 22,
  Struct = 23,
  Event = 24,
  Operator = 25,
  TypeParameter = 26,
}

/** 层级化文档符号（textDocument/documentSymbol 主格式）。 */
export interface DocumentSymbol {
  readonly name: string
  readonly detail?: string
  readonly kind: SymbolKind
  readonly range: Range
  readonly selectionRange: Range
  readonly children?: DocumentSymbol[]
}

/** 扁平化符号信息（workspace/symbol 格式，documentSymbol 备选格式）。 */
export interface SymbolInformation {
  readonly name: string
  readonly kind: SymbolKind
  readonly tags?: number[]
  readonly deprecated?: boolean
  readonly location: Location
  readonly containerName?: string
}

/** CallHierarchyItem（prepareCallHierarchy 结果）。 */
export interface CallHierarchyItem {
  readonly name: string
  readonly kind: SymbolKind
  readonly tags?: number[]
  readonly detail?: string
  readonly uri: string
  readonly range: Range
  readonly selectionRange: Range
  readonly data?: unknown
}

/** incomingCalls 结果项。 */
export interface CallHierarchyIncomingCall {
  readonly from: CallHierarchyItem
  readonly fromRanges: Range[]
}

/** outgoingCalls 结果项。 */
export interface CallHierarchyOutgoingCall {
  readonly to: CallHierarchyItem
  readonly fromRanges: Range[]
}

// ============================================================================
// JSON-RPC 2.0 消息类型（LSP 传输层）
// ============================================================================

/** JSON-RPC 请求/通知公共字段。 */
export interface JsonRpcRequest {
  readonly jsonrpc: "2.0"
  readonly id?: number | string
  readonly method: string
  readonly params?: unknown
}

/** JSON-RPC 响应。 */
export interface JsonRpcResponse {
  readonly jsonrpc: "2.0"
  readonly id: number | string
  readonly result?: unknown
  readonly error?: JsonRpcError
}

/** JSON-RPC 错误。 */
export interface JsonRpcError {
  readonly code: number
  readonly message: string
  readonly data?: unknown
}

/** JSON-RPC 通知（无 id）。 */
export interface JsonRpcNotification {
  readonly jsonrpc: "2.0"
  readonly method: string
  readonly params?: unknown
}

// ============================================================================
// Server 配置
// ============================================================================

/** 单个 LSP server 配置（按语言映射）。 */
export interface LspServerConfig {
  /** 语言 ID（typescript/javascript/python/go 等）。 */
  readonly languageId: string
  /** server 启动命令（如 "typescript-language-server"）。 */
  readonly command: string
  /** 启动参数（如 ["--stdio"]）。 */
  readonly args?: ReadonlyArray<string>
  /** 该 server 处理的文件扩展名（如 [".ts", ".tsx", ".js", ".jsx"]）。 */
  readonly extensions?: ReadonlyArray<string>
}

// ============================================================================
// LspError — Schema.TaggedError
// ============================================================================

/**
 * LSP 模块统一错误。
 *
 * variants:
 * - `ServerNotInstalled` — LSP server 二进制未安装
 * - `ServerStartFailed` — 启动 LSP server 进程失败
 * - `RequestFailed` — JSON-RPC 请求失败（超时/错误响应/连接断开）
 * - `NotInitialized` — server 未初始化就发请求
 * - `UnsupportedLanguage` — 不支持的语言 ID
 */
export class LspError extends Schema.TaggedError<LspError>()("LspError", {
  message: Schema.String,
  languageId: Schema.optional(Schema.String),
  cause: Schema.optional(Schema.Unknown),
}) {}
