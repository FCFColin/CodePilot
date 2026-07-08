// @codepilot/llm — 协议中性数据模型
// 对应 Python: codepilot_foundation.protocols._core + providers.base 的 TypedDict
// 全盘 Effect-TS (ADR-024): 用 Schema.TaggedError / tagged union 表达

import { Schema } from "effect"

// ============================================================================
// 基础标量类型
// ============================================================================

export const ModelID = Schema.String.pipe(Schema.brand("ModelID"))
export type ModelID = typeof ModelID.Type

export const ProviderID = Schema.String.pipe(Schema.brand("ProviderID"))
export type ProviderID = typeof ProviderID.Type

export const ToolCallID = Schema.String.pipe(Schema.brand("ToolCallID"))
export type ToolCallID = typeof ToolCallID.Type

export const FinishReason = Schema.Literal(
  "stop",
  "length",
  "tool_calls",
  "content_filter",
  "max_tokens",
)
export type FinishReason = typeof FinishReason.Type

// ============================================================================
// Message / Content
// ============================================================================

export const Role = Schema.Literal("system", "user", "assistant", "tool")
export type Role = typeof Role.Type

/** 工具调用（已解析的 arguments 对象） */
export const ToolCall = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  arguments: Schema.Record({ key: Schema.String, value: Schema.Unknown }),
})
export type ToolCall = typeof ToolCall.Type

/** 通用消息结构 */
export const Message = Schema.Struct({
  role: Role,
  content: Schema.Union(Schema.String, Schema.Array(Schema.Object)),
})
export type Message = typeof Message.Type

/** Token 用量 */
export const Usage = Schema.Struct({
  inputTokens: Schema.Number,
  outputTokens: Schema.Number,
})
export type Usage = typeof Usage.Type

// ============================================================================
// LLMEvent — tagged union（对应 Python AgentEvent 的 5 个事件分支）
// 运行时用 plain object 构造（Schema 用于边界校验，非构造器）
// ============================================================================

export const TextDelta = Schema.Struct({
  _tag: Schema.Literal("TextDelta"),
  text: Schema.String,
})
export type TextDelta = typeof TextDelta.Type

export const ThinkingDelta = Schema.Struct({
  _tag: Schema.Literal("ThinkingDelta"),
  text: Schema.String,
})
export type ThinkingDelta = typeof ThinkingDelta.Type

export const ToolCallEvent = Schema.Struct({
  _tag: Schema.Literal("ToolCall"),
  id: Schema.String,
  name: Schema.String,
  arguments: Schema.Record({ key: Schema.String, value: Schema.Unknown }),
})
export type ToolCallEvent = typeof ToolCallEvent.Type

export const UsageEvent = Schema.Struct({
  _tag: Schema.Literal("Usage"),
  inputTokens: Schema.Number,
  outputTokens: Schema.Number,
})
export type UsageEvent = typeof UsageEvent.Type

export const Done = Schema.Struct({
  _tag: Schema.Literal("Done"),
  stopReason: Schema.String,
})
export type Done = typeof Done.Type

export const LLMEvent = Schema.Union(TextDelta, ThinkingDelta, ToolCallEvent, UsageEvent, Done)
export type LLMEvent = typeof LLMEvent.Type

// ============================================================================
// LLMRequest — 发往 provider 的请求
// ============================================================================

export const ProviderModel = Schema.Struct({
  provider: Schema.String,
  model: Schema.String,
})
export type ProviderModel = typeof ProviderModel.Type

export const LLMRequest = Schema.Struct({
  model: ProviderModel,
  messages: Schema.Array(Message),
  systemPrompt: Schema.String,
  tools: Schema.Array(Schema.Unknown),
  stream: Schema.Boolean,
  maxTokens: Schema.Number,
  temperature: Schema.Number,
})
export type LLMRequest = typeof LLMRequest.Type

// ============================================================================
// LLMError — TaggedError（对应 Python ProviderError 子类）
// 对齐 OpenCode LLMErrorReason: retryable + retryAfterMs 声明性字段
// 必须用 class extends Schema.TaggedError<Self>()(tag, fields) 模式（可 new）
// ============================================================================

export class AuthError extends Schema.TaggedError<AuthError>()("AuthError", {
  message: Schema.String,
  retryAfterMs: Schema.Number.pipe(Schema.optionalWith({ default: () => 0 })),
}) {
  static readonly retryable = false
}

export class RateLimitError extends Schema.TaggedError<RateLimitError>()("RateLimitError", {
  message: Schema.String,
  retryAfterMs: Schema.Number.pipe(Schema.optionalWith({ default: () => 0 })),
}) {
  static readonly retryable = true
}

export class TimeoutError extends Schema.TaggedError<TimeoutError>()("TimeoutError", {
  message: Schema.String,
  retryAfterMs: Schema.Number.pipe(Schema.optionalWith({ default: () => 0 })),
}) {
  static readonly retryable = true
}

export class ProviderError extends Schema.TaggedError<ProviderError>()("ProviderError", {
  message: Schema.String,
  retryAfterMs: Schema.Number.pipe(Schema.optionalWith({ default: () => 0 })),
}) {
  static readonly retryable = true
}

export class FailoverError extends Schema.TaggedError<FailoverError>()("FailoverError", {
  message: Schema.String,
}) {}

export const LLMError = Schema.Union(AuthError, RateLimitError, TimeoutError, ProviderError, FailoverError)
export type LLMError = AuthError | RateLimitError | TimeoutError | ProviderError | FailoverError

/** 判断错误是否可重试（基于错误类型 + retryable 静态属性）。 */
export function isRetryableError(err: unknown): boolean {
  if (err instanceof RateLimitError) return RateLimitError.retryable
  if (err instanceof TimeoutError) return TimeoutError.retryable
  if (err instanceof ProviderError) return ProviderError.retryable
  if (err instanceof AuthError) return AuthError.retryable
  return false
}

// ============================================================================
// JSON 修复工具（对应 Python repair_json）
// ============================================================================

/** 尝试修复常见的 JSON 格式错误：补全未闭合括号、删除尾随逗号。 */
export function repairJson(s: string): string {
  const openBraces = (s.match(/{/g)?.length ?? 0) - (s.match(/}/g)?.length ?? 0)
  let out = s + "}".repeat(Math.max(0, openBraces))
  const openBrackets = (out.match(/\[/g)?.length ?? 0) - (out.match(/\]/g)?.length ?? 0)
  out += "]".repeat(Math.max(0, openBrackets))
  out = out.replace(/,(\s*[}\]])/g, "$1")
  return out
}

/** 尝试解析 JSON，失败时尝试修复后重试。 */
export function tryParseJson(text: string): Record<string, unknown> | null {
  try {
    return JSON.parse(text) as Record<string, unknown>
  } catch {
    // fallthrough
  }
  try {
    return JSON.parse(text.trimEnd().replace(/[,\n\r\s]+$/, "") + "\n}") as Record<string, unknown>
  } catch {
    return null
  }
}