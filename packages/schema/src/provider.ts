// provider 模块 Schema (P1-10)
// 定义 Provider 类型 / 运行时配置 / 响应结构 Schema
// 与 core/src/schema/provider.ts + llm/src/types.ts 互补, 此处为独立包最小版本
import { Schema } from "effect"

// ============================================================================
// Provider 类型 (12 个真实 Provider)
// ============================================================================

export const ProviderType = Schema.Literal(
  "openai",
  "anthropic",
  "google",
  "groq",
  "mistral",
  "azure",
  "openrouter",
  "together",
  "deepseek",
  "ollama",
  "lmstudio",
  "mock",
)
export type ProviderType = Schema.Schema.Type<typeof ProviderType>

// ============================================================================
// ThinkingConfig
// ============================================================================

export const ReasoningEffort = Schema.Literal("low", "medium", "high")
export type ReasoningEffort = Schema.Schema.Type<typeof ReasoningEffort>

export const ProviderThinkingConfig = Schema.Struct({
  enabled: Schema.Boolean,
  reasoning_effort: ReasoningEffort,
  budget_tokens: Schema.optional(Schema.Int.pipe(Schema.positive())),
})
export type ProviderThinkingConfig = typeof ProviderThinkingConfig.Type

// ============================================================================
// RuntimeProviderConfig
// ============================================================================

export const ProviderConfig = Schema.Struct({
  type: ProviderType,
  api_key: Schema.optional(Schema.String),
  base_url: Schema.String,
  model: Schema.String,
  max_tokens: Schema.Int.pipe(Schema.positive()),
  temperature: Schema.Number.pipe(Schema.between(0, 2)),
  top_p: Schema.Number.pipe(Schema.between(0, 1)),
  stream: Schema.Boolean,
  thinking: ProviderThinkingConfig,
  connect_timeout_ms: Schema.Number.pipe(Schema.positive()),
  request_timeout_ms: Schema.Number.pipe(Schema.positive()),
})
export type ProviderConfig = typeof ProviderConfig.Type

// ============================================================================
// Provider 响应与用量
// ============================================================================

export const ProviderUsage = Schema.Struct({
  input_tokens: Schema.Int,
  output_tokens: Schema.Int,
})
export type ProviderUsage = typeof ProviderUsage.Type

export const ProviderToolCall = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  arguments: Schema.Unknown,
})
export type ProviderToolCall = typeof ProviderToolCall.Type

export const ProviderResponse = Schema.Struct({
  text: Schema.String,
  thinking: Schema.String,
  tool_calls: Schema.Array(ProviderToolCall),
  stop_reason: Schema.String,
  usage: ProviderUsage,
})
export type ProviderResponse = typeof ProviderResponse.Type

// ============================================================================
// Provider 能力与健康状况
// ============================================================================

export const ProviderCapabilities = Schema.Struct({
  supports_streaming: Schema.Boolean,
  supports_tool_call: Schema.Boolean,
  supports_vision: Schema.Boolean,
  supports_reasoning: Schema.Boolean,
  supports_prompt_cache: Schema.Boolean,
})
export type ProviderCapabilities = typeof ProviderCapabilities.Type

export const ProviderHealthStatus = Schema.Literal("healthy", "degraded", "unhealthy")
export type ProviderHealthStatus = Schema.Schema.Type<typeof ProviderHealthStatus>

export const ProviderHealth = Schema.Struct({
  provider_id: Schema.String,
  status: ProviderHealthStatus,
  last_check_ms: Schema.Number,
  consecutive_failures: Schema.Int.pipe(Schema.nonNegative()),
  latency_ms: Schema.optional(Schema.Number),
})
export type ProviderHealth = typeof ProviderHealth.Type
