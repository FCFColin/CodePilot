// models Schema 定义 (Pydantic → Effect Schema)
// 对应 Python: codepilot/models/registry.py 中的 Pydantic 模型
// 全盘 Effect-TS (ADR-024): BaseModel → Schema.Class
import { Schema } from "effect"

// 默认值辅助: required 字段 + 构造与解码默认值 (对应 Pydantic Field(default=...))
const req = <A, I, R>(schema: Schema.Schema<A, I, R>, def: () => A) =>
  schema.pipe(
    Schema.optional,
    Schema.withDefaults({ constructor: def as any, decoding: def as any }),
  ) as unknown as Schema.Schema<A, I, R>

// ---------------------------------------------------------------------------
// ModelPricingSchema (对应 Python ModelPricing)
// 单位: $/1M tokens
// ---------------------------------------------------------------------------

export class ModelPricing extends Schema.Class<ModelPricing>("ModelPricing")({
  input: req(Schema.Number, () => 0.0),
  output: req(Schema.Number, () => 0.0),
  cache_read: req(Schema.Number, () => 0.0),
  cache_write: req(Schema.Number, () => 0.0),
}) {}

// ---------------------------------------------------------------------------
// ModelCapabilitiesSchema (对应 Python ModelCapabilities)
// ---------------------------------------------------------------------------

export class ModelCapabilities extends Schema.Class<ModelCapabilities>("ModelCapabilities")({
  tool_call: req(Schema.Boolean, () => true),
  vision: req(Schema.Boolean, () => false),
  reasoning: req(Schema.Boolean, () => false),
  streaming: req(Schema.Boolean, () => true),
  prompt_cache: req(Schema.Boolean, () => false),
}) {}

// ---------------------------------------------------------------------------
// ModelInfoSchema (对应 Python ModelInfo)
// 参考 cline GatewayModelDefinition: id / name / providerId / capabilities / pricing
// ---------------------------------------------------------------------------

export class ModelInfo extends Schema.Class<ModelInfo>("ModelInfo")({
  name: Schema.String,
  display_name: req(Schema.String, () => ""),
  provider: req(Schema.String, () => ""),
  context_window: req(Schema.Int.pipe(Schema.positive()), () => 128000),
  max_output_tokens: req(Schema.Int.pipe(Schema.positive()), () => 8192),
  pricing: req(ModelPricing, () => new ModelPricing({ input: 0.0, output: 0.0, cache_read: 0.0, cache_write: 0.0 })),
  capabilities: req(ModelCapabilities, () => new ModelCapabilities({ tool_call: true, vision: false, reasoning: false, streaming: true, prompt_cache: false })),
  aliases: req(Schema.Array(Schema.String), () => []),
}) {}
