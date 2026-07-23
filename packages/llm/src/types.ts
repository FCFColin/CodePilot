// @codepilot/llm — 协议中性数据模型
// : 用 Schema.TaggedError / tagged union 表达

import { Schema } from 'effect';

// ============================================================================
// Provider 配置类型（统一，供 providers/ 子目录与 index.ts 共享）
// ============================================================================

/**
 * Provider 类型标识 — 统一定义，涵盖 LLM 适配器类型 + Provider 工厂类型。
 *
 * - LLM 适配器层（makeAnthropicLive / makeOpenAICompatLive / ...）使用前 7 种
 * - Provider 工厂层（openaiFactory / groqFactory / ...）使用后 12 种
 * - "openai-compat" 是抽象类型，"openai"/"groq"/"deepseek" 等是具体 OpenAI 兼容 provider
 */
export type ProviderType =
  // ── LLM 适配器类型（makeXxxLive）──
  | 'anthropic'
  | 'openai-compat'
  | 'google-ai'
  | 'grok'
  | 'openrouter'
  // ── Provider 工厂类型（xxxFactory）──
  | 'openai'
  | 'google'
  | 'groq'
  | 'mistral'
  | 'azure'
  | 'together'
  | 'deepseek'
  | 'ollama'
  | 'lmstudio'
  | 'sensenova'
  | 'mock';

/**
 * Provider 统一配置 — 扩展字段覆盖所有 provider 需求。
 *
 * 必填字段：type + apiKey
 * 可选字段：baseUrl / region / projectId / location（provider 专用）
 * 高级字段：model / maxTokens / temperature / topP / stream / thinking / timeouts
 */
export interface ProviderConfig {
  readonly type: ProviderType;
  /** apiKey 明文（SecretStr 解包后的值，由调用方在安全边界处处理） */
  readonly apiKey: string;
  readonly baseUrl?: string;
  // ── 高级字段（Provider 工厂使用，LLM 适配器可忽略）──
  readonly model?: string;
  readonly maxTokens?: number;
  readonly temperature?: number;
  readonly topP?: number;
  readonly stream?: boolean;
  readonly thinking?: ThinkingConfig;
  readonly connectTimeoutMs?: number;
  readonly requestTimeoutMs?: number;
}

/** 推理/思考模式配置 */
export interface ThinkingConfig {
  readonly enabled: boolean;
  readonly reasoningEffort: 'low' | 'medium' | 'high';
  readonly budgetTokens?: number;
}

// ============================================================================
// 基础标量类型
// ============================================================================

export const ModelID = Schema.String.pipe(Schema.brand('ModelID'));
export type ModelID = typeof ModelID.Type;

export const ProviderID = Schema.String.pipe(Schema.brand('ProviderID'));
export type ProviderID = typeof ProviderID.Type;

export const ToolCallID = Schema.String.pipe(Schema.brand('ToolCallID'));
export type ToolCallID = typeof ToolCallID.Type;

export const FinishReason = Schema.Literal(
  'stop',
  'length',
  'tool_calls',
  'content_filter',
  'max_tokens',
);
export type FinishReason = typeof FinishReason.Type;

// ============================================================================
// Message / Content
// ============================================================================

export const Role = Schema.Literal('system', 'user', 'assistant', 'tool');
export type Role = typeof Role.Type;

/** 工具调用（已解析的 arguments 对象） */
export const ToolCall = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  arguments: Schema.Record({ key: Schema.String, value: Schema.Unknown }),
});
export type ToolCall = typeof ToolCall.Type;

/** 通用消息结构 */
export const Message = Schema.Struct({
  role: Role,
  content: Schema.Union(Schema.String, Schema.Array(Schema.Object)),
});
export type Message = typeof Message.Type;

/** Token 用量 */
export const Usage = Schema.Struct({
  inputTokens: Schema.Number,
  outputTokens: Schema.Number,
});
export type Usage = typeof Usage.Type;

// ============================================================================
// LLMEvent — tagged union（对应 Python AgentEvent 的 5 个事件分支）
// 运行时用 plain object 构造（Schema 用于边界校验，非构造器）
// ============================================================================

export const TextDelta = Schema.Struct({
  _tag: Schema.Literal('TextDelta'),
  text: Schema.String,
});
export type TextDelta = typeof TextDelta.Type;

export const ThinkingDelta = Schema.Struct({
  _tag: Schema.Literal('ThinkingDelta'),
  text: Schema.String,
});
export type ThinkingDelta = typeof ThinkingDelta.Type;

export const ToolCallEvent = Schema.Struct({
  _tag: Schema.Literal('ToolCall'),
  id: Schema.String,
  name: Schema.String,
  arguments: Schema.Record({ key: Schema.String, value: Schema.Unknown }),
});
export type ToolCallEvent = typeof ToolCallEvent.Type;

export const UsageEvent = Schema.Struct({
  _tag: Schema.Literal('Usage'),
  inputTokens: Schema.Number,
  outputTokens: Schema.Number,
});
export type UsageEvent = typeof UsageEvent.Type;

export const Done = Schema.Struct({
  _tag: Schema.Literal('Done'),
  stopReason: Schema.String,
});
export type Done = typeof Done.Type;

export const LLMEvent = Schema.Union(TextDelta, ThinkingDelta, ToolCallEvent, UsageEvent, Done);
export type LLMEvent = typeof LLMEvent.Type;

// ============================================================================
// LLMRequest — 发往 provider 的请求
// ============================================================================

export const ProviderModel = Schema.Struct({
  provider: Schema.String,
  model: Schema.String,
});
export type ProviderModel = typeof ProviderModel.Type;

export const LLMRequest = Schema.Struct({
  model: ProviderModel,
  messages: Schema.Array(Message),
  systemPrompt: Schema.String,
  tools: Schema.Array(Schema.Unknown),
  stream: Schema.Boolean,
  maxTokens: Schema.optional(Schema.Number),
  temperature: Schema.Number,
  /**
   * Thinking/推理配置（Task P1-10）。
   *
   * 仅当模型支持 thinking（见 thinking.ts `modelSupportsThinking`）且用户输入含
   * ultrathink 关键词时，由 adaptLLMProvider 注入。Provider 读取此字段决定是否
   * 在 HTTP body 中注入 `thinking: { type: "enabled", budget_tokens }`（Anthropic）
   * 或忽略（OpenAI 等用 reasoning_effort）。
   */
  thinking: Schema.optional(
    Schema.Struct({
      enabled: Schema.Boolean,
      reasoningEffort: Schema.Literal('low', 'medium', 'high'),
      budgetTokens: Schema.Number.pipe(Schema.optional),
    }),
  ),
  /**
   * Vision 图像附件（Task P1-9）。
   *
   * 由 usePasteHandler 收集后通过 AgentRequest.images 传入，
   * adaptLLMProvider 在构造 LLMRequest 时透传至此。Protocol.formatRequest
   * 把 images 合并到最后一条 user 消息的 content blocks 中（按 provider
   * 原生格式：Anthropic 用 image block + base64 source；OpenAI 用 image_url
   * + data URL；Gemini 用 inlineData）。
   *
   * 字段：data = base64 字符串（不含 data: 前缀），mediaType = "image/png" 等。
   *
   * Provider 不支持 vision 时（如某些 ollama 模型），应忽略此字段并按文本路径走。
   */
  images: Schema.optional(
    Schema.Array(
      Schema.Struct({
        data: Schema.String,
        mediaType: Schema.String,
      }),
    ),
  ),
});
export type LLMRequest = typeof LLMRequest.Type;

// ============================================================================
// ProviderResponse — LLM 调用结果（供 AgentLoop 消费）
// 单一来源定义，core/agent/types.ts re-export
// ============================================================================

/** Provider 返回的累积响应。 */
export interface ProviderResponse {
  readonly text: string;
  readonly thinking: string;
  readonly toolCalls: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly arguments: Readonly<Record<string, unknown>>;
  }>;
  readonly stopReason: string;
  readonly usage: { readonly inputTokens: number; readonly outputTokens: number };
}

// ============================================================================
// LLMError — TaggedError（对应 Python ProviderError 子类）
// 对齐 OpenCode LLMErrorReason: retryable + retryAfterMs 声明性字段
// 必须用 class extends Schema.TaggedError<Self>()(tag, fields) 模式（可 new）
// ============================================================================

export class AuthError extends Schema.TaggedError<AuthError>()('AuthError', {
  message: Schema.String,
  retryAfterMs: Schema.Number.pipe(Schema.optionalWith({ default: () => 0 })),
}) {
  static readonly retryable = false;
}

export class RateLimitError extends Schema.TaggedError<RateLimitError>()('RateLimitError', {
  message: Schema.String,
  retryAfterMs: Schema.Number.pipe(Schema.optionalWith({ default: () => 0 })),
}) {
  static readonly retryable = true;
}

export class TimeoutError extends Schema.TaggedError<TimeoutError>()('TimeoutError', {
  message: Schema.String,
  retryAfterMs: Schema.Number.pipe(Schema.optionalWith({ default: () => 0 })),
}) {
  static readonly retryable = true;
}

export class ProviderError extends Schema.TaggedError<ProviderError>()('ProviderError', {
  message: Schema.String,
  retryAfterMs: Schema.Number.pipe(Schema.optionalWith({ default: () => 0 })),
}) {
  static readonly retryable = true;
}

export class FailoverError extends Schema.TaggedError<FailoverError>()('FailoverError', {
  message: Schema.String,
}) {}

export const LLMError = Schema.Union(
  AuthError,
  RateLimitError,
  TimeoutError,
  ProviderError,
  FailoverError,
);
export type LLMError = AuthError | RateLimitError | TimeoutError | ProviderError | FailoverError;

/** 判断错误是否可重试（基于错误类型 + retryable 静态属性）。 */
export function isRetryableError(err: unknown): boolean {
  if (err instanceof RateLimitError) return RateLimitError.retryable;
  if (err instanceof TimeoutError) return TimeoutError.retryable;
  if (err instanceof ProviderError) return ProviderError.retryable;
  if (err instanceof AuthError) return AuthError.retryable;
  return false;
}

// ============================================================================
// JSON 修复工具（对应 Python repair_json）
// ============================================================================

/** 尝试修复常见的 JSON 格式错误：补全未闭合括号、删除尾随逗号。 */
export function repairJson(s: string): string {
  const openBraces = (s.match(/{/g)?.length ?? 0) - (s.match(/}/g)?.length ?? 0);
  let out = s + '}'.repeat(Math.max(0, openBraces));
  const openBrackets = (out.match(/\[/g)?.length ?? 0) - (out.match(/\]/g)?.length ?? 0);
  out += ']'.repeat(Math.max(0, openBrackets));
  out = out.replace(/,(\s*[}\]])/g, '$1');
  return out;
}

/** 尝试解析 JSON，失败时尝试修复后重试。 */
export function tryParseJson(text: string): Record<string, unknown> | null {
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    // fallthrough
  }
  try {
    return JSON.parse(text.trimEnd().replace(/[,\n\r\s]+$/, '') + '\n}') as Record<string, unknown>;
  } catch {
    return null;
  }
}
