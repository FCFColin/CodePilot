// agent 模块 Schema (P1-10)
// 定义 Agent 标识 / 模式 / 请求 Schema
// 与 core/src/schema/agent.ts 互补, 此处为独立包最小版本
import { Schema } from "effect"

// ============================================================================
// Agent 标识与模式
// ============================================================================

export const AgentId = Schema.String.pipe(Schema.brand("AgentId"))
export type AgentId = Schema.Schema.Type<typeof AgentId>

export const AgentMode = Schema.Literal("code", "plan", "ask")
export type AgentMode = Schema.Schema.Type<typeof AgentMode>

// ============================================================================
// Agent 定义
// ============================================================================

export const AgentRole = Schema.Struct({
  name: AgentMode,
  description: Schema.String,
  only_readonly: Schema.Boolean,
  max_tool_calls_per_turn: Schema.Int.pipe(Schema.nonNegative()),
})
export type AgentRole = typeof AgentRole.Type

export const AgentDefinition = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  mode: AgentMode,
  description: Schema.String,
  system_prompt: Schema.String,
  only_readonly: Schema.Boolean,
  max_tool_calls_per_turn: Schema.Int.pipe(Schema.nonNegative()),
})
export type AgentDefinition = typeof AgentDefinition.Type

// ============================================================================
// Agent 请求
// ============================================================================

export const AgentRequest = Schema.Struct({
  user_input: Schema.String,
  session_id: Schema.String,
  agent_id: Schema.optional(Schema.String),
  mode: Schema.optional(AgentMode),
  goal_mode: Schema.optional(Schema.Boolean),
  goal: Schema.optional(Schema.String),
})
export type AgentRequest = typeof AgentRequest.Type
