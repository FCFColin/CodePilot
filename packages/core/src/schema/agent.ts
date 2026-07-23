// agent 模块 Schema 定义 (T3.5 #86)
// 对应 agent/types.ts 中的 interface，提供 Effect Schema 可解码版本
// : Schema.Class 同时生成运行时解码器与类型
//
// 设计要点:
// - 与 agent/types.ts 并存: types.ts 提供 readonly interface (Snapshot),
//   本文件提供 Schema.Class (带解码器), 供 IPC / 持久化 / 跨进程序列化使用
// - AgentEvent 为判别联合, 用 Schema.Union + 各变体 Schema.Class 自动生成 _tag
import { Schema } from 'effect';

// ============================================================================
// Agent 标识与角色
// ============================================================================

/** AgentId branded string (对应 agent/types.ts AgentId)。 */
export const AgentId = Schema.String.pipe(Schema.brand('AgentId'));
export type AgentId = Schema.Schema.Type<typeof AgentId>;

/** Agent 模式名 (对应 agent/types.ts AgentModeName)。 */
export const AgentModeName = Schema.Literal('code', 'plan', 'ask');
export type AgentModeName = Schema.Schema.Type<typeof AgentModeName>;

/** Agent 角色 (对应 agent/types.ts AgentRole)。 */
export class AgentRole extends Schema.Class<AgentRole>('AgentRole')({
  name: AgentModeName,
  description: Schema.String,
  only_readonly: Schema.Boolean,
  max_tool_calls_per_turn: Schema.Int.pipe(Schema.nonNegative()),
}) {}

// ============================================================================
// 工具调用相关 (与 protocol/types.ts ToolCall 互补, 此处为 agent 视角)
// ============================================================================

/** Agent 视角的工具调用 (对应 agent/types.ts ToolCall)。 */
export class AgentToolCall extends Schema.Class<AgentToolCall>('AgentToolCall')({
  id: Schema.String,
  name: Schema.String,
  arguments: Schema.Unknown,
}) {}

/** 工具调用结果 (对应 agent/types.ts ToolResult)。 */
export class ToolResult extends Schema.Class<ToolResult>('ToolResult')({
  tool_call_id: Schema.String,
  name: Schema.String,
  content: Schema.String,
  success: Schema.Boolean,
  duration_ms: Schema.Number,
}) {}

// ============================================================================
// Provider 响应 (对应 agent/types.ts ProviderResponse)
// ============================================================================

export class ProviderUsage extends Schema.Class<ProviderUsage>('ProviderUsage')({
  input_tokens: Schema.Int,
  output_tokens: Schema.Int,
}) {}

export class ProviderResponse extends Schema.Class<ProviderResponse>('ProviderResponse')({
  text: Schema.String,
  thinking: Schema.String,
  tool_calls: Schema.Array(AgentToolCall),
  stop_reason: Schema.String,
  usage: ProviderUsage,
}) {}

export class ProviderCallResult extends Schema.Class<ProviderCallResult>('ProviderCallResult')({
  response: Schema.optional(ProviderResponse),
  error_msg: Schema.optional(Schema.String),
  loop_detected: Schema.Boolean,
}) {}

// ============================================================================
// AgentRequest (对应 agent/types.ts AgentRequest)
// ============================================================================

export class AgentRequest extends Schema.Class<AgentRequest>('AgentRequest')({
  user_input: Schema.String,
  session_id: Schema.String,
  mode: Schema.optional(AgentModeName),
  goal_mode: Schema.optional(Schema.Boolean),
  goal: Schema.optional(Schema.String),
}) {}

// ============================================================================
// AgentEvent 判别联合 (对应 agent/types.ts AgentEvent)
// 各变体用 Schema.taggedClass 风格, 通过 type 字段判别
// ============================================================================

export class TextDeltaEvent extends Schema.Class<TextDeltaEvent>('TextDeltaEvent')({
  type: Schema.Literal('text_delta'),
  text: Schema.String,
}) {}

export class ThinkingDeltaEvent extends Schema.Class<ThinkingDeltaEvent>('ThinkingDeltaEvent')({
  type: Schema.Literal('thinking_delta'),
  text: Schema.String,
}) {}

export class ToolCallEvent extends Schema.Class<ToolCallEvent>('ToolCallEvent')({
  type: Schema.Literal('tool_call'),
  name: Schema.String,
  arguments: Schema.Unknown,
}) {}

export class ToolResultEvent extends Schema.Class<ToolResultEvent>('ToolResultEvent')({
  type: Schema.Literal('tool_result'),
  name: Schema.String,
  result: Schema.String,
  success: Schema.Boolean,
}) {}

export class UsageEvent extends Schema.Class<UsageEvent>('UsageEvent')({
  type: Schema.Literal('usage'),
  input_tokens: Schema.Int,
  output_tokens: Schema.Int,
}) {}

export class ErrorEvent extends Schema.Class<ErrorEvent>('ErrorEvent')({
  type: Schema.Literal('error'),
  error: Schema.String,
}) {}

export class TurnEndEvent extends Schema.Class<TurnEndEvent>('TurnEndEvent')({
  type: Schema.Literal('turn_end'),
}) {}

export class GoalAchievedEvent extends Schema.Class<GoalAchievedEvent>('GoalAchievedEvent')({
  type: Schema.Literal('goal_achieved'),
  text: Schema.String,
}) {}

/** AgentEvent 判别联合 (对应 agent/types.ts AgentEvent)。 */
export const AgentEvent = Schema.Union(
  TextDeltaEvent,
  ThinkingDeltaEvent,
  ToolCallEvent,
  ToolResultEvent,
  UsageEvent,
  ErrorEvent,
  TurnEndEvent,
  GoalAchievedEvent,
);
export type AgentEvent = Schema.Schema.Type<typeof AgentEvent>;

// ============================================================================
// ModeConfig (对应 agent/types.ts ModeConfig)
// ============================================================================

export class ModeConfig extends Schema.Class<ModeConfig>('ModeConfig')({
  name: AgentModeName,
  system_prompt: Schema.String,
  only_readonly: Schema.Boolean,
  max_tool_calls_per_turn: Schema.Int.pipe(Schema.nonNegative()),
}) {}

// ============================================================================
// SubAgent Schema (合并自 subagent.ts — 子代理是 agent 的子主题)
// 供 SubAgentService IPC 传输 + 任务持久化使用
// ============================================================================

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
