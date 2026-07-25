// model 模块 Schema (P1-10)
// 定义模型配置与变体 Schema
// 与 core/src/models/schema.ts 互补, 此处为独立包最小版本
import { Schema } from "effect"

// ============================================================================
// 模型变体
// ============================================================================

export const ModelVariant = Schema.Literal(
  "chat",
  "reasoning",
  "vision",
  "embedding",
  "coder",
)
export type ModelVariant = Schema.Schema.Type<typeof ModelVariant>

// ============================================================================
// 模型配置
// ============================================================================

export const ModelConfig = Schema.Struct({
  id: Schema.String,
  provider: Schema.String,
  name: Schema.String,
  variant: ModelVariant,
  context_window: Schema.Int.pipe(Schema.positive()),
  max_output_tokens: Schema.Int.pipe(Schema.positive()),
  supports_streaming: Schema.Boolean,
  supports_tool_call: Schema.Boolean,
  supports_vision: Schema.Boolean,
  supports_reasoning: Schema.Boolean,
  default_temperature: Schema.Number.pipe(Schema.between(0, 2)),
  default_top_p: Schema.Number.pipe(Schema.between(0, 1)),
})
export type ModelConfig = typeof ModelConfig.Type

// ============================================================================
// 模型别名 (供 CLI 用户简写使用)
// ============================================================================

export const ModelAlias = Schema.Struct({
  alias: Schema.String,
  provider: Schema.String,
  model: Schema.String,
})
export type ModelAlias = typeof ModelAlias.Type
