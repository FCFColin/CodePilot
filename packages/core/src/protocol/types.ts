// protocol 模块类型定义
// 对应 Python: codepilot/protocols/ + legacy providers/_protocols.py 的 re-export
//   (从 codepilot_foundation.protocols._core 导入: AgentEvent/Message/TextDelta/...)
//
// 设计说明:
// - Python src/codepilot/protocols/ 为空目录, 实际协议定义在 codepilot_foundation 包中
// - 此处基于 legacy providers/_protocols.py 的 re-export 列表重建 TS 类型
// - 使用 Effect Schema.Class 定义可解码的类型; 同时导出 readonly interface (Snapshot)
// - 注意: 目录名为 protocol (单数), 避免与 provider 目录冲突
import { Data, Effect, Schema } from "effect"

// ---------------------------------------------------------------------------
// 错误类型
// ---------------------------------------------------------------------------

export class ProtocolError extends Data.Error<"ProtocolError"> {
  readonly _tag = "ProtocolError"
  constructor(readonly message: string) {
    super()
  }
}

// ---------------------------------------------------------------------------
// 角色 (对应 OpenAI / Anthropic 的 message.role)
// ---------------------------------------------------------------------------

export const MessageRole = Schema.Literal(
  "system",
  "user",
  "assistant",
  "tool",
  "developer",
)
export type MessageRole = Schema.Schema.Type<typeof MessageRole>

// ---------------------------------------------------------------------------
// Usage (token 用量, 对应 Python Usage)
// ---------------------------------------------------------------------------

export class Usage extends Schema.Class<Usage>("Usage")({
  input_tokens: Schema.Int,
  output_tokens: Schema.Int,
  cache_read_tokens: Schema.optional(Schema.Int),
  cache_write_tokens: Schema.optional(Schema.Int),
}) {}

export interface UsageSnapshot {
  readonly inputTokens: number
  readonly outputTokens: number
  readonly cacheReadTokens?: number
  readonly cacheWriteTokens?: number
}

// ---------------------------------------------------------------------------
// 消息内容块 (text / image / tool_use / tool_result)
// ---------------------------------------------------------------------------

export const ContentBlock = Schema.Union(
  Schema.Struct({
    type: Schema.Literal("text"),
    text: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("image"),
    source: Schema.Union(
      Schema.Struct({
        type: Schema.Literal("base64"),
        media_type: Schema.String,
        data: Schema.String,
      }),
      Schema.Struct({
        type: Schema.Literal("url"),
        url: Schema.String,
      }),
    ),
  }),
  Schema.Struct({
    type: Schema.Literal("tool_use"),
    id: Schema.String,
    name: Schema.String,
    input: Schema.Unknown,
  }),
  Schema.Struct({
    type: Schema.Literal("tool_result"),
    tool_use_id: Schema.String,
    content: Schema.Union(Schema.String, Schema.Unknown),
    is_error: Schema.optional(Schema.Boolean),
  }),
)
export type ContentBlock = Schema.Schema.Type<typeof ContentBlock>

// ---------------------------------------------------------------------------
// Message (chat message, 对应 Python Message)
// ---------------------------------------------------------------------------

export class Message extends Schema.Class<Message>("Message")({
  role: MessageRole,
  content: Schema.Union(Schema.String, Schema.Array(ContentBlock)),
  name: Schema.optional(Schema.String),
}) {}

// ---------------------------------------------------------------------------
// ToolCall (工具调用, 对应 Python ToolCall)
// ---------------------------------------------------------------------------

export class ToolCall extends Schema.Class<ToolCall>("ToolCall")({
  id: Schema.String,
  name: Schema.String,
  /** 工具参数 (JSON 解码后的对象) */
  arguments: Schema.Unknown,
}) {}

// ---------------------------------------------------------------------------
// ToolCallResult (工具调用结果, 对应 Python ToolCallResult)
// ---------------------------------------------------------------------------

export class ToolCallResult extends Schema.Class<ToolCallResult>("ToolCallResult")({
  id: Schema.String,
  name: Schema.String,
  content: Schema.String,
  is_error: Schema.optional(Schema.Boolean),
}) {}

// ---------------------------------------------------------------------------
// 流式增量 (对应 Python TextDelta / ThinkingDelta)
// ---------------------------------------------------------------------------

export class TextDelta extends Schema.Class<TextDelta>("TextDelta")({
  type: Schema.Literal("text"),
  delta: Schema.String,
}) {}

export class ThinkingDelta extends Schema.Class<ThinkingDelta>("ThinkingDelta")({
  type: Schema.Literal("thinking"),
  delta: Schema.String,
}) {}

// ---------------------------------------------------------------------------
// Done (终止事件, 对应 Python Done, 携带最终 usage)
// ---------------------------------------------------------------------------

export class Done extends Schema.Class<Done>("Done")({
  type: Schema.Literal("done"),
  usage: Usage,
  finish_reason: Schema.optional(Schema.String),
}) {}

// ---------------------------------------------------------------------------
// AgentEvent (流式事件联合类型, 对应 Python AgentEvent)
// ---------------------------------------------------------------------------

export const AgentEvent = Schema.Union(
  TextDelta,
  ThinkingDelta,
  ToolCall,
  ToolCallResult,
  Done,
)
export type AgentEvent = Schema.Schema.Type<typeof AgentEvent>

// ---------------------------------------------------------------------------
// ProviderProtocol (对应 Python ProviderProtocol)
// LLM Provider 最小契约: stream / generate
// ---------------------------------------------------------------------------

/** Provider 流式生成的事件流 */
export type StreamResult = Effect.Effect<AgentEvent, ProtocolError>

/** ProviderProtocol: 最小 LLM provider 契约 (对应 Python ProviderProtocol) */
export interface ProviderProtocol {
  readonly id: string
  /** 流式生成 (AsyncIterable / Effect Stream of AgentEvent) */
  readonly stream: (
    messages: ReadonlyArray<Message>,
    options?: Readonly<Record<string, unknown>>,
  ) => StreamResult
  /** 一次性生成 (返回最终消息) */
  readonly generate: (
    messages: ReadonlyArray<Message>,
    options?: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<Message, ProtocolError>
}
