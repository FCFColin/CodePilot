/**
 * 工具输入 Schema 定义 + toInputSchema 转换函数。
 *
 * 所有高级工具的输入 Schema 集中定义，供工具文件导入。
 * toInputSchema 将 Effect Schema 转为 JSON Schema 格式（用于 LLM tool discovery）。
 */
import { Schema } from "effect"

// ============================================================================
// toInputSchema — Effect Schema → JSON Schema 转换
// ============================================================================

/**
 * 将 Effect Schema 转为 JSON Schema 格式（Record<string, unknown>）。
 *
 * 这是一个简化实现，提取 Schema 的基本结构信息。
 * 完整的 Schema → JSON Schema 转换可使用 @effect/schema 的 JSONSchema.make。
 */
export function toInputSchema(schema: Schema.Schema<any>): Record<string, unknown> {
  try {
    // 尝试使用 @effect/schema 的 JSONSchema.make（如果可用）
    const jsonSchema = (Schema as any).JSONSchema?.make?.(schema)
    if (jsonSchema) return jsonSchema
  } catch {
    // 降级到简化格式
  }
  // 降级：返回最小 JSON Schema
  return { type: "object", additionalProperties: true }
}

// ============================================================================
// 工具输入 Schema 定义
// ============================================================================

// --- web_search ---
export const WebSearchInput = Schema.Struct({
  query: Schema.String,
  maxResults: Schema.optional(Schema.Number.pipe(Schema.between(1, 20))),
  timeoutSeconds: Schema.optional(Schema.Number.pipe(Schema.between(1, 60))),
})
export type WebSearchInputType = typeof WebSearchInput.Type

// --- web_fetch ---
export const WebFetchInput = Schema.Struct({
  url: Schema.String,
  format: Schema.optional(Schema.Literal("text", "markdown", "html")),
  maxLength: Schema.optional(Schema.Number.pipe(Schema.between(1, 1_048_576))),
  timeoutSeconds: Schema.optional(Schema.Number.pipe(Schema.between(1, 60))),
})
export type WebFetchInputType = typeof WebFetchInput.Type

// --- todo ---
export const TodoInput = Schema.Struct({
  action: Schema.Literal("add", "list", "update", "remove", "clear"),
  content: Schema.optional(Schema.String),
  id: Schema.optional(Schema.String),
  priority: Schema.optional(Schema.Literal("low", "medium", "high")),
  status: Schema.optional(Schema.Literal("pending", "in_progress", "completed", "failed")),
})
export type TodoInputType = typeof TodoInput.Type

// --- ask_user_question ---
export const AskUserQuestionInput = Schema.Struct({
  questions: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      prompt: Schema.String,
      options: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          label: Schema.String,
        }),
      ).pipe(Schema.minItems(2)),
      allowMultiple: Schema.optional(Schema.Boolean),
    }),
  ),
})
export type AskUserQuestionInputType = typeof AskUserQuestionInput.Type

// --- ctx_inspect ---
export const CtxInspectInput = Schema.Struct({
  field: Schema.optional(Schema.String),
})
export type CtxInspectInputType = typeof CtxInspectInput.Type

// --- sleep ---
export const SleepInput = Schema.Struct({
  ms: Schema.Number.pipe(Schema.positive()),
})
export type SleepInputType = typeof SleepInput.Type

// --- snip ---
export const SnipInput = Schema.Struct({
  action: Schema.Literal("add", "get", "list", "remove", "clear"),
  id: Schema.optional(Schema.String),
  content: Schema.optional(Schema.String),
  tag: Schema.optional(Schema.String),
})
export type SnipInputType = typeof SnipInput.Type

// --- workflow ---
export const WorkflowInput = Schema.Struct({
  action: Schema.Literal("run", "list", "get", "cancel"),
  workflowId: Schema.optional(Schema.String),
  definition: Schema.optional(Schema.String),
  steps: Schema.optional(Schema.Array(Schema.String)),
})
export type WorkflowInputType = typeof WorkflowInput.Type

// --- verify ---
export const VerifyPlanExecutionInput = Schema.Struct({
  planId: Schema.optional(Schema.String),
  checkAll: Schema.optional(Schema.Boolean),
})
export type VerifyPlanExecutionInputType = typeof VerifyPlanExecutionInput.Type

// --- plan_mode ---
export const EnterPlanModeInput = Schema.Struct({
  goal: Schema.optional(Schema.String),
})
export type EnterPlanModeInputType = typeof EnterPlanModeInput.Type

export const ExitPlanModeInput = Schema.Struct({
  summary: Schema.optional(Schema.String),
})
export type ExitPlanModeInputType = typeof ExitPlanModeInput.Type

// --- worktree ---
export const EnterWorktreeInput = Schema.Struct({
  branch: Schema.String,
  path: Schema.optional(Schema.String),
})
export type EnterWorktreeInputType = typeof EnterWorktreeInput.Type

export const ExitWorktreeInput = Schema.Struct({
  branch: Schema.optional(Schema.String),
  remove: Schema.optional(Schema.Boolean),
})
export type ExitWorktreeInputType = typeof ExitWorktreeInput.Type

// --- notebook_edit ---
export const NotebookEditInput = Schema.Struct({
  path: Schema.String,
  cellId: Schema.optional(Schema.String),
  cellType: Schema.optional(Schema.Literal("code", "markdown")),
  operation: Schema.Literal("insert", "delete", "replace"),
  source: Schema.String,
})
export type NotebookEditInputType = typeof NotebookEditInput.Type

// --- power_shell ---
export const PowerShellInput = Schema.Struct({
  command: Schema.String,
  timeout: Schema.optional(Schema.Number),
  workdir: Schema.optional(Schema.String),
})
export type PowerShellInputType = typeof PowerShellInput.Type

// --- memory ---
export const MemoryInput = Schema.Struct({
  action: Schema.Literal("list", "add", "get", "delete", "clear", "render"),
  key: Schema.optional(Schema.String),
  content: Schema.optional(Schema.String),
  scope: Schema.optional(Schema.Literal("project", "general")),
  tags: Schema.optional(Schema.Array(Schema.String)),
})
export type MemoryInputType = typeof MemoryInput.Type

// --- skill ---
// action 可选，缺省时由 makeSkillTool 默认为 "execute"（见 tools/skill.ts）
export const SkillInput = Schema.Struct({
  action: Schema.optional(Schema.Literal("list", "execute", "info", "search")),
  skillName: Schema.optional(Schema.String),
  query: Schema.optional(Schema.String),
  args: Schema.optional(Schema.Record({ key: Schema.String, value: Schema.Unknown })),
})
export type SkillInputType = typeof SkillInput.Type

// --- repomap ---
export const RepoMapInput = Schema.Struct({
  rootPath: Schema.optional(Schema.String),
  query: Schema.optional(Schema.String),
  maxTokens: Schema.optional(Schema.Number),
  includeFiles: Schema.optional(Schema.Array(Schema.String)),
  excludePatterns: Schema.optional(Schema.Array(Schema.String)),
})
export type RepoMapInputType = typeof RepoMapInput.Type

// --- task ---
export const TaskInput = Schema.Struct({
  action: Schema.Literal("create", "list", "get", "cancel", "enable", "disable"),
  name: Schema.optional(Schema.String),
  cronExpr: Schema.optional(Schema.String),
  taskPrompt: Schema.optional(Schema.String),
  taskId: Schema.optional(Schema.String),
})
export type TaskInputType = typeof TaskInput.Type

// --- subagent ---
export const SubagentInput = Schema.Struct({
  task: Schema.String,
  systemPrompt: Schema.optional(Schema.String),
  toolNames: Schema.optional(Schema.Array(Schema.String)),
  maxToolCalls: Schema.optional(Schema.Number.pipe(Schema.between(1, 100))),
  parallelTasks: Schema.optional(Schema.Array(Schema.String)),
  agentId: Schema.optional(Schema.String),
  model: Schema.optional(Schema.String),
})
export type SubagentInputType = typeof SubagentInput.Type

// --- web_browser ---
export const WebBrowserInput = Schema.Struct({
  action: Schema.Literal("navigate", "click", "fill", "screenshot", "get_text", "evaluate", "close"),
  url: Schema.optional(Schema.String),
  selector: Schema.optional(Schema.String),
  value: Schema.optional(Schema.String),
  script: Schema.optional(Schema.String),
  waitFor: Schema.optional(Schema.String),
  timeoutMs: Schema.optional(Schema.Number.pipe(Schema.between(1000, 60000))),
})
export type WebBrowserInputType = typeof WebBrowserInput.Type

// --- mcp ---
export const McpInput = Schema.Struct({
  action: Schema.optional(Schema.Literal("list", "call", "status", "connect", "disconnect")),
  server: Schema.optional(Schema.String),
  toolName: Schema.optional(Schema.String),
  args: Schema.optional(Schema.Record({ key: Schema.String, value: Schema.Unknown })),
})
export type McpInputType = typeof McpInput.Type

// --- mcp-resources ---
export const ListMcpResourcesInput = Schema.Struct({
  server: Schema.optional(Schema.String),
})
export type ListMcpResourcesInputType = typeof ListMcpResourcesInput.Type

export const ReadMcpResourceInput = Schema.Struct({
  server: Schema.String,
  uri: Schema.String,
})
export type ReadMcpResourceInputType = typeof ReadMcpResourceInput.Type

export const McpAuthInput = Schema.Struct({
  server: Schema.String,
  action: Schema.Literal("status", "authenticate", "revoke"),
})
export type McpAuthInputType = typeof McpAuthInput.Type

// --- lsp ---
// LSP 工具输入（Task P0-3）。
// 9 种 operation 对应 9 个 LSP 方法（见 tools/lsp/index.ts）。
// line/character 为 1-based（编辑器惯例），工具内部转换为 LSP 0-based。
// workspaceSymbol 操作不需要 filePath/position，但为统一 schema 仍要求传入
// （工具内部忽略）。
export const LspInput = Schema.Struct({
  operation: Schema.Literal(
    "goToDefinition",
    "findReferences",
    "hover",
    "documentSymbol",
    "workspaceSymbol",
    "goToImplementation",
    "prepareCallHierarchy",
    "incomingCalls",
    "outgoingCalls",
  ).annotations({
    description:
      "LSP operation: goToDefinition / findReferences / hover / documentSymbol / workspaceSymbol / goToImplementation / prepareCallHierarchy / incomingCalls / outgoingCalls",
  }),
  filePath: Schema.String.annotations({
    description: "Absolute or relative path to the file (1-based line/character positions)",
  }),
  line: Schema.optional(
    Schema.Number.pipe(Schema.int(), Schema.positive()),
  ).annotations({
    description: "1-based line number (required for position-based operations)",
  }),
  character: Schema.optional(
    Schema.Number.pipe(Schema.int(), Schema.positive()),
  ).annotations({
    description: "1-based character offset (required for position-based operations)",
  }),
  query: Schema.optional(Schema.String).annotations({
    description: "Symbol query string (workspaceSymbol only). Defaults to empty (all symbols).",
  }),
})
export type LspInputType = typeof LspInput.Type
