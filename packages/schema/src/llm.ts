// llm 模块 Schema (P1-10)
// 定义 LLM 请求 / 响应 / 消息结构 Schema
// 与 llm/src/types.ts 互补, 此处为独立包最小版本 (避免引入跨包依赖)
import { Schema } from "effect"

// ============================================================================
// 消息角色与基础标量
// ============================================================================

export const LLMRole = Schema.Literal("system", "user", "assistant", "tool")
export type LLMRole = Schema.Schema.Type<typeof LLMRole>

// ============================================================================
// LLM 消息
// ============================================================================

export const LLMMessage = Schema.Struct({
  role: LLMRole,
  content: Schema.Union(Schema.String, Schema.Array(Schema.Unknown)),
})
export type LLMMessage = typeof LLMMessage.Type

// ============================================================================
// Provider 模型标识
// ============================================================================

export const LLMProviderModel = Schema.Struct({
  provider: Schema.String,
  model: Schema.String,
})
export type LLMProviderModel = typeof LLMProviderModel.Type

// ============================================================================
// LLM 请求
// ============================================================================

export const LLMRequest = Schema.Struct({
  model: LLMProviderModel,
  messages: Schema.Array(LLMMessage),
  system_prompt: Schema.String,
  tools: Schema.Array(Schema.Unknown),
  stream: Schema.Boolean,
  max_tokens: Schema.Int.pipe(Schema.positive()),
  temperature: Schema.Number,
  top_p: Schema.optional(Schema.Number),
})
export type LLMRequest = typeof LLMRequest.Type

// ============================================================================
// LLM 响应
// ============================================================================

export const LLMUsage = Schema.Struct({
  input_tokens: Schema.Int,
  output_tokens: Schema.Int,
})
export type LLMUsage = typeof LLMUsage.Type

export const LLMResponse = Schema.Struct({
  text: Schema.String,
  thinking: Schema.optional(Schema.String),
  stop_reason: Schema.String,
  usage: LLMUsage,
})
export type LLMResponse = typeof LLMResponse.Type
