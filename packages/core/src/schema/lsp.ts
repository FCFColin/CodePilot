// lsp 模块 Schema 定义
// LSP 诊断信息跨进程 IPC / 持久化使用
import { Schema } from "effect"

/** LSP 诊断严重级别 (对应 LSP DiagnosticSeverity)。 */
export const DiagnosticSeverity = Schema.Literal("error", "warning", "info", "hint")
export type DiagnosticSeverity = Schema.Schema.Type<typeof DiagnosticSeverity>

/** LSP 诊断条目 (对应 lsp/types.ts Diagnostic)。 */
export class LSPDiagnostic extends Schema.Class<LSPDiagnostic>("LSPDiagnostic")({
  file_path: Schema.String,
  line: Schema.Int.pipe(Schema.positive()),
  column: Schema.Int.pipe(Schema.positive()),
  severity: DiagnosticSeverity,
  source: Schema.String,
  message: Schema.String,
}) {}
