// lsp 模块 Schema 定义 (T3.5 #86)
// 对应 lsp/types.ts 中的 interface，提供 Effect Schema 可解码版本
// 供 LSP 诊断/位置 IPC 传输使用
import { Schema } from "effect"

/** LSP 诊断严重级别 (对应 lsp/types.ts DiagnosticSeverity)。 */
export const DiagnosticSeverity = Schema.Literal(
  "error",
  "warning",
  "information",
  "hint",
)
export type DiagnosticSeverity = Schema.Schema.Type<typeof DiagnosticSeverity>

/** LSP 诊断信息 (对应 lsp/types.ts LSPDiagnostic)。 */
export class LSPDiagnostic extends Schema.Class<LSPDiagnostic>("LSPDiagnostic")({
  file_path: Schema.String,
  line: Schema.Int.pipe(Schema.nonNegative()),
  column: Schema.Int.pipe(Schema.nonNegative()),
  severity: DiagnosticSeverity,
  source: Schema.String,
  message: Schema.String,
}) {}

/** LSP 位置信息 (对应 lsp/types.ts LSPLocation)。 */
export class LSPLocation extends Schema.Class<LSPLocation>("LSPLocation")({
  file_path: Schema.String,
  line: Schema.Int.pipe(Schema.nonNegative()),
  column: Schema.Int.pipe(Schema.nonNegative()),
  end_line: Schema.Int.pipe(Schema.nonNegative()),
  end_column: Schema.Int.pipe(Schema.nonNegative()),
}) {}

/** LSP 工作区符号 (对应 lsp/types.ts LSPSymbol)。 */
export class LSPSymbol extends Schema.Class<LSPSymbol>("LSPSymbol")({
  name: Schema.String,
  kind: Schema.Int,
  file_path: Schema.String,
  line: Schema.Int.pipe(Schema.nonNegative()),
  column: Schema.Int.pipe(Schema.nonNegative()),
}) {}

/** LSP Hover 内容 (对应 lsp/types.ts LSPHover)。 */
export class LSPHover extends Schema.Class<LSPHover>("LSPHover")({
  content: Schema.String,
  format: Schema.Literal("markdown", "plaintext"),
}) {}
