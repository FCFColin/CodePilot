import { Schema } from "effect"

/**
 * Tool input/output schemas.
 *
 * Each built-in tool exposes its input Schema here so the registry can
 * validate raw input before invoking `execute`, and so external callers
 * (MCP, REST) can derive a JSON schema for tool discovery.
 *
 * Schemas use @effect/schema 0.75.x API (Schema.Struct, Schema.optional,
 * Schema.annotations for descriptions).
 */

/** Positive integer >0. */
export const PositiveInt = Schema.Number.pipe(
  Schema.int(),
  Schema.greaterThan(0),
)

/** Non-negative integer >=0. */
export const NonNegInt = Schema.Number.pipe(
  Schema.int(),
  Schema.greaterThanOrEqualTo(0),
)

/** Bounded positive int used for line offsets / limits. */
export const Limit = Schema.Number.pipe(
  Schema.int(),
  Schema.greaterThan(0),
  Schema.lessThanOrEqualTo(10_000),
)

/** Bash tool input. */
export const BashInput = Schema.Struct({
  command: Schema.String.annotations({ description: "Shell command string to execute" }),
  workdir: Schema.String.pipe(Schema.optional).annotations({
    description: "Working directory. Defaults to ctx.workdir or process cwd.",
  }),
  timeout: PositiveInt.pipe(
    Schema.lessThanOrEqualTo(10 * 60 * 1000),
    Schema.optional,
  ).annotations({
    description: "Timeout in milliseconds (max 600000). Defaults to 120000.",
  }),
})

/** Read tool input. */
export const ReadInput = Schema.Struct({
  path: Schema.String.annotations({ description: "Absolute or relative file path to read" }),
  offset: NonNegInt.pipe(Schema.optional).annotations({
    description: "1-based line offset to start reading from. Defaults to 1.",
  }),
  limit: Limit.pipe(Schema.optional).annotations({
    description: "Maximum number of lines to return. Defaults to 2000.",
  }),
})

/** Write tool input. */
export const WriteInput = Schema.Struct({
  path: Schema.String.annotations({ description: "File path to write" }),
  content: Schema.String.annotations({ description: "Content to write to the file" }),
  createDirs: Schema.Boolean.pipe(Schema.optional).annotations({
    description: "Create parent directories if missing. Defaults to true.",
  }),
})

/** Edit tool input. */
export const EditInput = Schema.Struct({
  path: Schema.String.annotations({ description: "File path to edit" }),
  oldString: Schema.String.annotations({ description: "Exact text to replace" }),
  newString: Schema.String.annotations({
    description: "Replacement text. Must differ from oldString.",
  }),
  replaceAll: Schema.Boolean.pipe(Schema.optional).annotations({
    description: "Replace all occurrences (default false).",
  }),
})

/** Glob tool input. */
export const GlobInput = Schema.Struct({
  pattern: Schema.String.annotations({
    description: "Glob pattern (e.g. **/*.ts). Supports *, **, and {a,b}.",
  }),
  path: Schema.String.pipe(Schema.optional).annotations({
    description: "Root directory. Defaults to ctx.workdir or process cwd.",
  }),
  limit: Limit.pipe(Schema.optional).annotations({
    description: "Maximum number of results. Defaults to 1000.",
  }),
})

/** Grep tool input. */
export const GrepInput = Schema.Struct({
  pattern: Schema.String.annotations({
    description: "Regular expression pattern to search for",
  }),
  path: Schema.String.pipe(Schema.optional).annotations({
    description: "Root directory or single file. Defaults to ctx.workdir or process cwd.",
  }),
  include: Schema.String.pipe(Schema.optional).annotations({
    description: "Glob filter for files to include (e.g. *.ts).",
  }),
  limit: Limit.pipe(Schema.optional).annotations({
    description: "Maximum number of matches. Defaults to 1000.",
  }),
})

/** Fetch tool input. */
export const FetchInput = Schema.Struct({
  url: Schema.String.annotations({
    description: "HTTP or HTTPS URL to fetch",
  }),
  format: Schema.Literal("text", "markdown", "html").pipe(Schema.optional).annotations({
    description: "Output format. Defaults to markdown.",
  }),
  timeout: PositiveInt.pipe(
    Schema.lessThanOrEqualTo(120),
    Schema.optional,
  ).annotations({
    description: "Timeout in seconds (max 120). Defaults to 30.",
  }),
})

// ===========================================================================
// 高级工具输入 Schema（T1.D.8 迁移自 Python codepilot_tools/_impl/）
// ===========================================================================

/** WebSearch tool input. 对应 Python web_search（未实现，TS 新增基础版）。 */
export const WebSearchInput = Schema.Struct({
  query: Schema.String.annotations({
    description: "Search query string",
  }),
  maxResults: PositiveInt.pipe(
    Schema.lessThanOrEqualTo(20),
    Schema.optional,
  ).annotations({
    description: "Maximum results to return (max 20). Defaults to 5.",
  }),
  timeout: PositiveInt.pipe(
    Schema.lessThanOrEqualTo(60),
    Schema.optional,
  ).annotations({
    description: "Timeout in seconds (max 60). Defaults to 15.",
  }),
})

/** WebFetch tool input. 对应 Python codepilot_tools/_impl/web_fetch.py。 */
export const WebFetchInput = Schema.Struct({
  url: Schema.String.annotations({
    description: "URL to fetch (must start with http:// or https://)",
  }),
  maxBytes: PositiveInt.pipe(
    Schema.lessThanOrEqualTo(1024 * 1024),
    Schema.optional,
  ).annotations({
    description: "Maximum response bytes (max 1MB). Defaults to 50KB.",
  }),
  timeout: PositiveInt.pipe(
    Schema.lessThanOrEqualTo(60),
    Schema.optional,
  ).annotations({
    description: "Request timeout in seconds (max 60). Defaults to 15.",
  }),
})

/** Todo tool input. 对应 Python plan_tool.py + todo 语义（in-memory 任务列表）。 */
export const TodoInput = Schema.Struct({
  action: Schema.Literal("add", "list", "update", "remove", "clear").annotations({
    description:
      "Operation: add/create a todo, list all, update status, remove by id, or clear all",
  }),
  id: Schema.String.pipe(Schema.optional).annotations({
    description: "Todo ID (required for update/remove)",
  }),
  content: Schema.String.pipe(Schema.optional).annotations({
    description: "Todo content text (required for add)",
  }),
  status: Schema.Literal("pending", "in_progress", "completed", "failed").pipe(
    Schema.optional,
  ).annotations({
    description: "New status (required for update)",
  }),
  priority: Schema.Literal("low", "medium", "high").pipe(Schema.optional).annotations({
    description: "Priority (add only). Defaults to medium.",
  }),
})

/** MCP tool input. 调用 McpClientService.callTool({server}__{tool})。 */
export const McpInput = Schema.Struct({
  toolName: Schema.String.annotations({
    description:
      "MCP tool name in `{server}__{tool}` format (e.g. `github__create_issue`)",
  }),
  args: Schema.Record({ key: Schema.String, value: Schema.Unknown }).annotations({
    description: "Arguments object to pass to the MCP tool",
  }),
})

/** Skill tool input. 对应 Python use_skill.py。 */
export const SkillInput = Schema.Struct({
  skillName: Schema.String.annotations({
    description: "Name of the skill to activate",
  }),
  args: Schema.Record({ key: Schema.String, value: Schema.Unknown }).pipe(Schema.optional).annotations({
    description: "Optional arguments to pass to the skill",
  }),
})

/** Subagent tool input. 对应 Python spawn_subagent.py。 */
export const SubagentInput = Schema.Struct({
  task: Schema.String.annotations({
    description: "Task description for the subagent to execute",
  }),
  systemPrompt: Schema.String.pipe(Schema.optional).annotations({
    description: "Custom system prompt. Empty uses default subagent prompt.",
  }),
  toolNames: Schema.Array(Schema.String).pipe(Schema.optional).annotations({
    description: "Tool names available to subagent. Empty uses default read-only set.",
  }),
  parallelTasks: Schema.Array(Schema.String).pipe(Schema.optional).annotations({
    description: "Additional parallel tasks (each executed independently)",
  }),
  maxToolCalls: PositiveInt.pipe(
    Schema.lessThanOrEqualTo(100),
    Schema.optional,
  ).annotations({
    description: "Max tool calls per subagent (max 100). Defaults to 10.",
  }),
})

/** Memory tool input. 对应 Python memory/manager.py（通过 MemoryService 调用）。 */
export const MemoryInput = Schema.Struct({
  action: Schema.Literal("add", "get", "list", "delete", "clear", "render").annotations({
    description: "Memory operation: add/get/list/delete/clear/render",
  }),
  key: Schema.String.pipe(Schema.optional).annotations({
    description: "Memory key (required for add/get/delete)",
  }),
  content: Schema.String.pipe(Schema.optional).annotations({
    description: "Memory content text (required for add)",
  }),
  scope: Schema.Literal("project", "general").pipe(Schema.optional).annotations({
    description: "Memory scope. Defaults to project.",
  }),
  tags: Schema.Array(Schema.String).pipe(Schema.optional).annotations({
    description: "Optional tags (add only)",
  }),
})

/** RepoMap tool input. 对应 Python repomap/mapper.py（通过 RepoMapService 调用）。 */
export const RepoMapInput = Schema.Struct({
  rootPath: Schema.String.annotations({
    description: "Workspace root path to build the repo map for",
  }),
  query: Schema.String.pipe(Schema.optional).annotations({
    description: "Optional query to rank files by relevance",
  }),
})

/** Task tool input. 任务管理（通过 SchedulerService 持久化定时任务）。 */
export const TaskInput = Schema.Struct({
  action: Schema.Literal("create", "list", "get", "cancel", "enable", "disable").annotations({
    description: "Task operation: create/list/get/cancel/enable/disable",
  }),
  name: Schema.String.pipe(Schema.optional).annotations({
    description: "Task name (create only)",
  }),
  cronExpr: Schema.String.pipe(Schema.optional).annotations({
    description: "Cron expression (create only, e.g. '*/5 * * * *')",
  }),
  taskPrompt: Schema.String.pipe(Schema.optional).annotations({
    description: "Prompt sent to agent when task fires (create only)",
  }),
  taskId: Schema.String.pipe(Schema.optional).annotations({
    description: "Task ID (get/cancel/enable/disable)",
  }),
})

// ===========================================================================
// 扩展工具输入 Schema（P4-3）
// ===========================================================================

/** NotebookEdit tool input. */
export const NotebookEditInput = Schema.Struct({
  path: Schema.String.annotations({ description: "Path to the .ipynb notebook file" }),
  operation: Schema.Literal("replace", "insert", "delete").annotations({
    description: "Cell operation: replace (overwrite), insert (add new), delete (remove)",
  }),
  cellId: Schema.String.pipe(Schema.optional).annotations({
    description: "Target cell ID (required for replace/delete)",
  }),
  cellType: Schema.Literal("code", "markdown", "raw").pipe(Schema.optional).annotations({
    description: "New cell type (required for insert)",
  }),
  source: Schema.String.annotations({ description: "New cell source content" }),
})

/** PowerShell tool input. */
export const PowerShellInput = Schema.Struct({
  command: Schema.String.annotations({ description: "PowerShell command string to execute" }),
  workdir: Schema.String.pipe(Schema.optional).annotations({
    description: "Working directory. Defaults to ctx.workdir or process cwd.",
  }),
  timeout: PositiveInt.pipe(
    Schema.lessThanOrEqualTo(10 * 60 * 1000),
    Schema.optional,
  ).annotations({
    description: "Timeout in milliseconds (max 600000). Defaults to 120000.",
  }),
})

/** EnterPlanMode tool input. */
export const EnterPlanModeInput = Schema.Struct({
  goal: Schema.String.pipe(Schema.optional).annotations({
    description: "Optional goal to scope the planning effort",
  }),
})

/** ExitPlanMode tool input. */
export const ExitPlanModeInput = Schema.Struct({
  summary: Schema.String.pipe(Schema.optional).annotations({
    description: "Optional plan summary to record before exiting plan mode",
  }),
})

/** EnterWorktree tool input. */
export const EnterWorktreeInput = Schema.Struct({
  branch: Schema.String.annotations({ description: "Branch name for the worktree" }),
  path: Schema.String.pipe(Schema.optional).annotations({
    description: "Path for the worktree directory. Defaults to a temp dir.",
  }),
})

/** ExitWorktree tool input. */
export const ExitWorktreeInput = Schema.Struct({
  path: Schema.String.pipe(Schema.optional).annotations({
    description: "Path of the worktree to exit and remove",
  }),
  branch: Schema.String.pipe(Schema.optional).annotations({
    description: "Branch name of the worktree to exit (alternative to path)",
  }),
  remove: Schema.Boolean.pipe(Schema.optional).annotations({
    description: "Whether to remove the worktree directory. Defaults to true.",
  }),
})

/** ListMcpResources tool input. */
export const ListMcpResourcesInput = Schema.Struct({
  server: Schema.String.annotations({
    description: "MCP server name to list resources for",
  }),
})

/** ReadMcpResource tool input. */
export const ReadMcpResourceInput = Schema.Struct({
  server: Schema.String.annotations({ description: "MCP server name" }),
  uri: Schema.String.annotations({ description: "Resource URI to read" }),
})

/** McpAuth tool input. */
export const McpAuthInput = Schema.Struct({
  server: Schema.String.annotations({ description: "MCP server name to authenticate" }),
  action: Schema.Literal("login", "logout", "status").annotations({
    description: "Auth action: login, logout, or check status",
  }),
})

/** VerifyPlanExecution tool input. */
export const VerifyPlanExecutionInput = Schema.Struct({
  planId: Schema.String.annotations({ description: "Plan ID to verify execution for" }),
})

/** CtxInspect tool input. */
export const CtxInspectInput = Schema.Struct({
  field: Schema.String.pipe(Schema.optional).annotations({
    description: "Specific context field to inspect. If omitted, shows all fields.",
  }),
})

/** Snip tool input. */
export const SnipInput = Schema.Struct({
  action: Schema.Literal("add", "get", "list", "remove", "clear").annotations({
    description: "Snip operation: add, get, list, remove, or clear a code snippet",
  }),
  id: Schema.String.pipe(Schema.optional).annotations({
    description: "Snip ID (required for apply/delete)",
  }),
  content: Schema.String.pipe(Schema.optional).annotations({
    description: "Snippet content (required for create)",
  }),
  tag: Schema.String.pipe(Schema.optional).annotations({
    description: "Optional tag for categorizing snippets",
  }),
})

/** Workflow tool input. */
export const WorkflowInput = Schema.Struct({
  action: Schema.Literal("create", "list", "run", "delete", "get", "cancel").annotations({
    description: "Workflow operation: create, list, run, delete, get, or cancel a workflow",
  }),
  workflowId: Schema.String.pipe(Schema.optional).annotations({
    description: "Workflow ID (required for run/delete)",
  }),
  definition: Schema.String.pipe(Schema.optional).annotations({
    description: "Workflow definition JSON (required for create)",
  }),
})

/** Sleep tool input. */
export const SleepInput = Schema.Struct({
  ms: PositiveInt.pipe(Schema.lessThanOrEqualTo(60_000)).annotations({
    description: "Milliseconds to sleep (max 60000)",
  }),
})

/** AskUserQuestion tool input. 对应 Claude Code AskUserQuestion 工具。 */
export const AskUserQuestionInput = Schema.Struct({
  questions: Schema.Array(
    Schema.Struct({
      id: Schema.String.annotations({
        description: "Unique identifier for this question (used in the response)",
      }),
      prompt: Schema.String.annotations({
        description: "The question text to display to the user",
      }),
      options: Schema.Array(
        Schema.Struct({
          id: Schema.String.annotations({
            description: "Unique identifier for this option",
          }),
          label: Schema.String.annotations({
            description: "Display text for this option",
          }),
        }),
      ).annotations({
        description: "Available options (minimum 2 required)",
      }),
      allowMultiple: Schema.Boolean.pipe(Schema.optional).annotations({
        description:
          "If true, user can select multiple options. Defaults to false.",
      }),
    }),
  ).annotations({
    description: "Array of questions to ask the user (minimum 1, recommended 1-3)",
  }),
})

/** Convert an @effect/schema Schema to a plain JSON Schema object (strips $schema/$defs). */
import { JSONSchema } from "effect"

export function toInputSchema(schema: Schema.Schema<any, any, any>): Record<string, unknown> {
  const raw = JSONSchema.make(schema) as unknown as Record<string, unknown>
  const { $schema, $defs, ...rest } = raw
  return rest
}

/** Direct type exports for tool input schemas. */
export type BashInputType = typeof BashInput.Type
export type ReadInputType = typeof ReadInput.Type
export type WriteInputType = typeof WriteInput.Type
export type EditInputType = typeof EditInput.Type
export type GlobInputType = typeof GlobInput.Type
export type GrepInputType = typeof GrepInput.Type
export type FetchInputType = typeof FetchInput.Type
export type WebSearchInputType = typeof WebSearchInput.Type
export type WebFetchInputType = typeof WebFetchInput.Type
export type TodoInputType = typeof TodoInput.Type
export type McpInputType = typeof McpInput.Type
export type SkillInputType = typeof SkillInput.Type
export type SubagentInputType = typeof SubagentInput.Type
export type MemoryInputType = typeof MemoryInput.Type
export type RepoMapInputType = typeof RepoMapInput.Type
export type TaskInputType = typeof TaskInput.Type
export type AskUserQuestionInputType = typeof AskUserQuestionInput.Type
export type NotebookEditInputType = typeof NotebookEditInput.Type
export type PowerShellInputType = typeof PowerShellInput.Type
export type EnterPlanModeInputType = typeof EnterPlanModeInput.Type
export type ExitPlanModeInputType = typeof ExitPlanModeInput.Type
export type EnterWorktreeInputType = typeof EnterWorktreeInput.Type
export type ExitWorktreeInputType = typeof ExitWorktreeInput.Type
export type ListMcpResourcesInputType = typeof ListMcpResourcesInput.Type
export type ReadMcpResourceInputType = typeof ReadMcpResourceInput.Type
export type McpAuthInputType = typeof McpAuthInput.Type
export type VerifyPlanExecutionInputType = typeof VerifyPlanExecutionInput.Type
export type CtxInspectInputType = typeof CtxInspectInput.Type
export type SnipInputType = typeof SnipInput.Type
export type WorkflowInputType = typeof WorkflowInput.Type
export type SleepInputType = typeof SleepInput.Type