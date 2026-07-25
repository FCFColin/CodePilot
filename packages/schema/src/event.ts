// event 模块 Schema (P1-10)
// 定义 AgentEvent 判别联合: text_delta / thinking_delta / tool_call / tool_result
// / usage / error / turn_end / goal_achieved
// 与 core/src/schema/agent.ts 中事件 Schema 互补, 此处为独立包最小版本
import { Schema } from "effect"

// ============================================================================
// 事件变体 (type 判别字段)
// ============================================================================

export const TextDeltaEvent = Schema.Struct({
  type: Schema.Literal("text_delta"),
  text: Schema.String,
})
export type TextDeltaEvent = typeof TextDeltaEvent.Type

export const ThinkingDeltaEvent = Schema.Struct({
  type: Schema.Literal("thinking_delta"),
  text: Schema.String,
})
export type ThinkingDeltaEvent = typeof ThinkingDeltaEvent.Type

export const ToolCallEvent = Schema.Struct({
  type: Schema.Literal("tool_call"),
  id: Schema.String,
  name: Schema.String,
  arguments: Schema.Unknown,
})
export type ToolCallEvent = typeof ToolCallEvent.Type

export const ToolResultEvent = Schema.Struct({
  type: Schema.Literal("tool_result"),
  tool_call_id: Schema.String,
  name: Schema.String,
  result: Schema.String,
  success: Schema.Boolean,
})
export type ToolResultEvent = typeof ToolResultEvent.Type

export const UsageEvent = Schema.Struct({
  type: Schema.Literal("usage"),
  input_tokens: Schema.Int,
  output_tokens: Schema.Int,
})
export type UsageEvent = typeof UsageEvent.Type

export const ErrorEvent = Schema.Struct({
  type: Schema.Literal("error"),
  error: Schema.String,
})
export type ErrorEvent = typeof ErrorEvent.Type

export const TurnEndEvent = Schema.Struct({
  type: Schema.Literal("turn_end"),
})
export type TurnEndEvent = typeof TurnEndEvent.Type

export const GoalAchievedEvent = Schema.Struct({
  type: Schema.Literal("goal_achieved"),
  text: Schema.String,
})
export type GoalAchievedEvent = typeof GoalAchievedEvent.Type

// ============================================================================
// AgentEvent 判别联合
// ============================================================================

export const AgentEvent = Schema.Union(
  TextDeltaEvent,
  ThinkingDeltaEvent,
  ToolCallEvent,
  ToolResultEvent,
  UsageEvent,
  ErrorEvent,
  TurnEndEvent,
  GoalAchievedEvent,
)
export type AgentEvent = typeof AgentEvent.Type
