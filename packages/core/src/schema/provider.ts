// provider 模块 Schema 定义 (T3.5 #86)
// 对应 provider/types.ts 中的 interface，提供 Effect Schema 可解码版本
// 与 config/schema.ts ProviderConfig 互补: config 版仅含 2 type, 本文件含全 12 type
import { Schema } from 'effect';

// ============================================================================
// Provider 类型 (对应 provider/types.ts ProviderType, 12 个真实 Provider)
// ============================================================================

export const ProviderType = Schema.Literal(
  'openai',
  'anthropic',
  'google',
  'groq',
  'mistral',
  'azure',
  'openrouter',
  'together',
  'deepseek',
  'ollama',
  'lmstudio',
  'mock',
);
export type ProviderType = Schema.Schema.Type<typeof ProviderType>;

// ============================================================================
// ThinkingConfig (对应 provider/types.ts ThinkingConfig)
// ============================================================================

export const ReasoningEffort = Schema.Literal('low', 'medium', 'high');
export type ReasoningEffort = Schema.Schema.Type<typeof ReasoningEffort>;

export class ProviderThinkingConfig extends Schema.Class<ProviderThinkingConfig>(
  'ProviderThinkingConfig',
)({
  enabled: Schema.Boolean,
  reasoning_effort: ReasoningEffort,
  budget_tokens: Schema.optional(Schema.Int.pipe(Schema.positive())),
}) {}

// ============================================================================
// RuntimeProviderConfig (对应 provider/types.ts ProviderConfig)
// 运行时配置 (经 config/schema.ts ProviderConfig 解码 + 转换后得到)
// ============================================================================

export class RuntimeProviderConfig extends Schema.Class<RuntimeProviderConfig>(
  'RuntimeProviderConfig',
)({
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
}) {}

// ============================================================================
// Provider 能力声明 (用于 ModelRegistry 路由)
// ============================================================================

export class ProviderCapabilities extends Schema.Class<ProviderCapabilities>(
  'ProviderCapabilities',
)({
  supports_streaming: Schema.Boolean,
  supports_tool_call: Schema.Boolean,
  supports_vision: Schema.Boolean,
  supports_reasoning: Schema.Boolean,
  supports_prompt_cache: Schema.Boolean,
}) {}

// ============================================================================
// Provider 健康状态 (用于 FailoverProvider 轮询)
// ============================================================================

export const ProviderHealthStatus = Schema.Literal('healthy', 'degraded', 'unhealthy');
export type ProviderHealthStatus = Schema.Schema.Type<typeof ProviderHealthStatus>;

export class ProviderHealth extends Schema.Class<ProviderHealth>('ProviderHealth')({
  provider_id: Schema.String,
  status: ProviderHealthStatus,
  last_check_ms: Schema.Number,
  consecutive_failures: Schema.Int.pipe(Schema.nonNegative()),
  latency_ms: Schema.optional(Schema.Number),
}) {}
