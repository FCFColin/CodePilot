// tool 模块 Schema 定义 (T3.5 #86)
// 补充 tool/schema.ts 之外的工具执行结果/错误 Schema
// 与 tool/schema.ts (16 个工具输入 Schema.Struct) 互补: 此处为执行结果 + 错误
import { Schema } from 'effect';

/** 工具执行状态 (对应 tool/types.ts ToolExecutionStatus)。 */
export const ToolExecutionStatus = Schema.Literal('success', 'error', 'cancelled', 'timeout');
export type ToolExecutionStatus = Schema.Schema.Type<typeof ToolExecutionStatus>;

/** 工具执行结果 (对应 tool/types.ts ToolExecutionResult)。 */
export class ToolExecutionResult extends Schema.Class<ToolExecutionResult>('ToolExecutionResult')({
  tool_name: Schema.String,
  status: ToolExecutionStatus,
  content: Schema.String,
  duration_ms: Schema.Number,
  error: Schema.optional(Schema.String),
}) {}

/** 工具元信息 (对应 tool/types.ts ToolMeta)。 */
export class ToolMeta extends Schema.Class<ToolMeta>('ToolMeta')({
  name: Schema.String,
  description: Schema.String,
  category: Schema.Literal('builtin', 'advanced', 'mcp', 'plugin'),
  requires_approval: Schema.Boolean,
}) {}

/** 工具调用请求 (供 IPC / subagent 调度使用)。 */
export class ToolCallRequest extends Schema.Class<ToolCallRequest>('ToolCallRequest')({
  tool_name: Schema.String,
  arguments: Schema.Unknown,
  timeout_ms: Schema.optional(Schema.Int.pipe(Schema.positive())),
}) {}
