// @codepilot/llm — SSE 流处理
// 对应 Python: providers._impl._sse_parser（Anthropic / OpenAI 兼容流式解析）
// 全盘 Effect-TS (ADR-024): 用 Stream + 自定义 parser 表达
//
// 注：LLMEvent 是 tagged union，运行时用 plain object 构造（Schema 用于边界校验，
//     非运行时构造器）。TaggedError 子类（ProviderError/FailoverError）才是类。

import { Effect, Stream } from "effect"
import { Done, LLMError, LLMEvent, ProviderError, repairJson, TextDelta, ThinkingDelta, ToolCallEvent, UsageEvent, tryParseJson } from "./types"

// 事件构造工厂（plain tagged object）
const textDelta = (text: string): TextDelta => ({ _tag: "TextDelta", text })
const thinkingDelta = (text: string): ThinkingDelta => ({ _tag: "ThinkingDelta", text })
const toolCallEvent = (id: string, name: string, arguments_: Record<string, unknown>): ToolCallEvent => ({
  _tag: "ToolCall",
  id,
  name,
  arguments: arguments_,
})
const usageEvent = (inputTokens: number, outputTokens: number): UsageEvent => ({
  _tag: "Usage",
  inputTokens,
  outputTokens,
})
const doneEvent = (stopReason: string): Done => ({ _tag: "Done", stopReason })

// ============================================================================
// SSE 帧（frame）— 对应 SSE 协议的 data:/event:/id: 行
// ============================================================================

export interface SSEFrame {
  readonly event?: string
  readonly data: string
  readonly id?: string
  readonly retry?: number
}

/**
 * 将原始文本字节流切分为 SSE 帧流。
 * 对应 OpenCode route/framing.ts 的 sseFraming。
 * SSE 协议：事件以空行分隔；每行 "field: value"。
 */
export function sseFraming(
  chunks: Stream.Stream<Uint8Array | string>,
): Stream.Stream<SSEFrame> {
  return chunks.pipe(
    Stream.map((c) => (typeof c === "string" ? c : new TextDecoder().decode(c))),
    Stream.mapAccum("", (buffer, chunk) => {
      const text = buffer + chunk
      const frames: SSEFrame[] = []
      let cursor = 0
      while (true) {
        const sep = text.indexOf("\n\n", cursor)
        if (sep === -1) break
        const block = text.slice(cursor, sep)
        cursor = sep + 2
        const frame = parseSSEBlock(block)
        if (frame !== null) frames.push(frame)
      }
      const remaining = text.slice(cursor)
      return [remaining, frames] as const
    }),
    Stream.flatMap((frames) => Stream.fromIterable(frames)),
  )
}

function parseSSEBlock(block: string): SSEFrame | null {
  const lines = block.split("\n")
  let event: string | undefined
  let data: string[] = []
  let id: string | undefined
  let retry: number | undefined
  for (const line of lines) {
    if (line === "" || line.startsWith(":")) continue
    const colon = line.indexOf(":")
    if (colon === -1) continue
    const field = line.slice(0, colon)
    let value = line.slice(colon + 1)
    if (value.startsWith(" ")) value = value.slice(1)
    if (field === "event") event = value
    else if (field === "data") data.push(value)
    else if (field === "id") id = value
    else if (field === "retry") retry = Number(value)
  }
  if (data.length === 0 && event === undefined) return null
  return { event, data: data.join("\n"), id, retry }
}

// ============================================================================
// OpenAI 兼容流式解析（对应 Python iter_stream_openai）
// ============================================================================

interface OpenAIDelta {
  readonly content?: string
  readonly reasoning_content?: string
  readonly reasoning?: string
  readonly tool_calls?: ReadonlyArray<{
    readonly index: number
    readonly id?: string
    readonly function?: { readonly name?: string; readonly arguments?: string }
  }>
}

interface OpenAIChoice {
  readonly delta?: OpenAIDelta
  readonly finish_reason?: string | null
}

interface OpenAIChunk {
  readonly choices?: ReadonlyArray<OpenAIChoice>
  readonly usage?: { readonly prompt_tokens?: number; readonly completion_tokens?: number } | null
}

interface PendingToolCall {
  id: string
  name: string
  arguments: string
}

/**
 * 解析 OpenAI 兼容 SSE 帧为 LLMEvent。
 * - delta.content → TextDelta
 * - delta.reasoning_content / reasoning → ThinkingDelta
 * - delta.tool_calls → 累积，finish_reason="tool_calls" 时发出 ToolCall
 * - chunk.usage → Usage
 * - finish_reason → Done
 */
export function parseOpenAIStream(
  frames: Stream.Stream<SSEFrame>,
  options: { readonly requestTimeoutMs?: number } = {},
): Stream.Stream<LLMEvent, LLMError> {
  const timeoutMs = options.requestTimeoutMs ?? 60_000
  const pending = new Map<number, PendingToolCall>()
  return frames.pipe(
    Stream.mapEffect((frame) =>
      Effect.try({
        try: () => parseOpenAIFrame(frame, pending),
        catch: (e) =>
          new ProviderError({ message: `OpenAI SSE 解析失败: ${String(e)}` }),
      }),
    ),
    Stream.flatMap((events) => Stream.fromIterable(events)),
    Stream.timeout(timeoutMs),
    Stream.catchAll((e) =>
      Stream.fail(
        new ProviderError({
          message: `OpenAI 流式响应 stall: ${e instanceof Error ? e.message : String(e)}`,
        }),
      ),
    ),
  )
}

function parseOpenAIFrame(
  frame: SSEFrame,
  pending: Map<number, PendingToolCall>,
): ReadonlyArray<LLMEvent> {
  const events: LLMEvent[] = []
  if (frame.data === "[DONE]") {
    return [doneEvent("stop")]
  }
  if (frame.data === "") return events
  const chunk = JSON.parse(frame.data) as OpenAIChunk

  if (chunk.usage) {
    events.push(usageEvent(chunk.usage.prompt_tokens ?? 0, chunk.usage.completion_tokens ?? 0))
  }

  const choice = chunk.choices?.[0]
  if (!choice) return events
  const delta = choice.delta
  if (delta?.content) events.push(textDelta(delta.content))
  const reasoning = delta?.reasoning_content ?? delta?.reasoning
  if (reasoning) events.push(thinkingDelta(reasoning))

  if (delta?.tool_calls) {
    for (const tc of delta.tool_calls) {
      const idx = tc.index ?? 0
      const cur = pending.get(idx) ?? { id: "", name: "", arguments: "" }
      pending.set(idx, {
        id: tc.id ?? cur.id,
        name: tc.function?.name ?? cur.name,
        arguments: cur.arguments + (tc.function?.arguments ?? ""),
      })
    }
  }

  if (choice.finish_reason) {
    if (choice.finish_reason === "tool_calls") {
      const indices = Array.from(pending.keys()).sort((a, b) => a - b)
      for (const idx of indices) {
        const tc = pending.get(idx)!
        const argumentsStr = tc.arguments
        let args: Record<string, unknown> = {}
        if (argumentsStr) {
          const parsed = tryParseJson(argumentsStr)
          if (parsed) args = parsed
          else {
            try {
              args = JSON.parse(repairJson(argumentsStr)) as Record<string, unknown>
            } catch {
              args = { _error: "invalid JSON", _raw: argumentsStr.slice(0, 500) }
            }
          }
        }
        events.push(toolCallEvent(tc.id, tc.name, args))
      }
    } else if (choice.finish_reason === "length") {
      events.push(
        textDelta(
          "\n[Response truncated due to max_tokens limit. Consider using /compact or increasing max_tokens.]",
        ),
      )
    }
    events.push(doneEvent(choice.finish_reason))
  }
  return events
}

// ============================================================================
// Anthropic 流式解析（对应 Python iter_stream_anthropic）
// ============================================================================

interface AnthropicEvent {
  readonly type: string
  readonly message?: { readonly usage?: { readonly input_tokens?: number; readonly output_tokens?: number } }
  readonly content_block?: { readonly type: string; readonly id?: string; readonly name?: string }
  readonly index?: number
  readonly delta?: {
    readonly type: string
    readonly text?: string
    readonly thinking?: string
    readonly partial_json?: string
    readonly stop_reason?: string
  }
  readonly usage?: { readonly output_tokens?: number }
}

interface AnthropicPending {
  id: string
  name: string
  arguments: string
}

/**
 * 解析 Anthropic SSE 帧为 LLMEvent。
 * 事件类型：message_start / content_block_start / content_block_delta / content_block_stop / message_delta / message_stop
 */
export function parseAnthropicStream(
  frames: Stream.Stream<SSEFrame>,
  options: { readonly requestTimeoutMs?: number } = {},
): Stream.Stream<LLMEvent, LLMError> {
  const timeoutMs = options.requestTimeoutMs ?? 60_000
  const state = {
    currentBlockType: null as string | null,
    currentBlockIndex: null as number | null,
    pending: new Map<number, AnthropicPending>(),
    stopReason: "",
  }
  return frames.pipe(
    Stream.mapEffect((frame) =>
      Effect.try({
        try: () => parseAnthropicFrame(frame, state),
        catch: (e) =>
          new ProviderError({ message: `Anthropic SSE 解析失败: ${String(e)}` }),
      }),
    ),
    Stream.flatMap((events) => Stream.fromIterable(events)),
    Stream.timeout(timeoutMs),
    Stream.catchAll((e) =>
      Stream.fail(
        new ProviderError({
          message: `Anthropic 流式响应 stall: ${e instanceof Error ? e.message : String(e)}`,
        }),
      ),
    ),
  )
}

function parseAnthropicFrame(
  frame: SSEFrame,
  state: {
    currentBlockType: string | null
    currentBlockIndex: number | null
    pending: Map<number, AnthropicPending>
    stopReason: string
  },
): ReadonlyArray<LLMEvent> {
  const events: LLMEvent[] = []
  if (frame.data === "") return events
  const ev = JSON.parse(frame.data) as AnthropicEvent

  switch (ev.type) {
    case "message_start": {
      const usage = ev.message?.usage
      if (usage) {
        events.push(usageEvent(usage.input_tokens ?? 0, usage.output_tokens ?? 0))
      }
      break
    }
    case "content_block_start": {
      const block = ev.content_block
      if (!block) break
      state.currentBlockType = block.type
      state.currentBlockIndex = ev.index ?? null
      if (block.type === "tool_use" && state.currentBlockIndex !== null) {
        state.pending.set(state.currentBlockIndex, {
          id: block.id ?? "",
          name: block.name ?? "",
          arguments: "",
        })
      }
      break
    }
    case "content_block_delta": {
      const delta = ev.delta
      if (!delta) break
      if (delta.type === "text_delta" && delta.text) {
        events.push(textDelta(delta.text))
      } else if (delta.type === "thinking_delta" && delta.thinking) {
        events.push(thinkingDelta(delta.thinking))
      } else if (
        delta.type === "input_json_delta" &&
        state.currentBlockIndex !== null &&
        state.pending.has(state.currentBlockIndex)
      ) {
        const cur = state.pending.get(state.currentBlockIndex)!
        state.pending.set(state.currentBlockIndex, {
          ...cur,
          arguments: cur.arguments + (delta.partial_json ?? ""),
        })
      }
      break
    }
    case "content_block_stop": {
      if (state.currentBlockType === "tool_use" && state.currentBlockIndex !== null) {
        const tc = state.pending.get(state.currentBlockIndex)
        if (tc) {
          let args: Record<string, unknown> = {}
          if (tc.arguments) {
            try {
              args = JSON.parse(tc.arguments) as Record<string, unknown>
            } catch {
              try {
                args = JSON.parse(repairJson(tc.arguments)) as Record<string, unknown>
              } catch {
                args = { _error: "invalid JSON", _raw: tc.arguments.slice(0, 500) }
              }
            }
          }
          events.push(toolCallEvent(tc.id, tc.name, args))
        }
      }
      state.currentBlockType = null
      state.currentBlockIndex = null
      break
    }
    case "message_delta": {
      const delta = ev.delta
      if (delta?.stop_reason) state.stopReason = delta.stop_reason
      if (ev.usage) {
        events.push(usageEvent(0, ev.usage.output_tokens ?? 0))
      }
      break
    }
    case "message_stop": {
      events.push(doneEvent(state.stopReason || "stop"))
      break
    }
  }
  return events
}

// ============================================================================
// 辅助：从字符串数组构造 SSE 帧 Stream（用于测试与一次性解析）
// ============================================================================

export function framesFromStrings(lines: ReadonlyArray<string>): Stream.Stream<SSEFrame> {
  return sseFraming(Stream.fromIterable(lines))
}