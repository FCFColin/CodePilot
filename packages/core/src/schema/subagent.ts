// subagent 模块 Schema 定义 (T3.5 #86)
// 对应 subagent/types.ts 中的 interface，提供 Effect Schema 可解码版本
// 供 SubAgentService IPC 传输 + 任务持久化使用
import { Schema } from 'effect';

/** 子代理任务定义 (对应 subagent/types.ts SubAgentTask)。 */
export class SubAgentTask extends Schema.Class<SubAgentTask>('SubAgentTask')({
  task: Schema.String,
  system_prompt: Schema.optional(Schema.String),
  tool_names: Schema.optional(Schema.Array(Schema.String)),
  max_tool_calls: Schema.optional(Schema.Int.pipe(Schema.positive())),
  max_iterations: Schema.optional(Schema.Int.pipe(Schema.positive())),
  max_context_tokens: Schema.optional(Schema.Int.pipe(Schema.positive())),
}) {}

/** 子代理执行结果 (对应 subagent/types.ts SubAgentResult)。 */
export class SubAgentResult extends Schema.Class<SubAgentResult>('SubAgentResult')({
  task: Schema.String,
  success: Schema.Boolean,
  output: Schema.String,
  error: Schema.optional(Schema.String),
}) {}

/** 子代理运行快照 (对应 subagent/types.ts RunInfo)。 */
export class RunInfo extends Schema.Class<RunInfo>('RunInfo')({
  name: Schema.String,
  started_at: Schema.Number,
}) {}
