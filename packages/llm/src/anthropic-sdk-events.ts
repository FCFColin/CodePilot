// packages/llm/src/anthropic-sdk-events.ts
// Anthropic SDK 事件 → LLMEvent 转换（bedrock 与 vertex 共用逻辑）
// P2-3-1: 从 bedrock.ts 提取，使翻译器可独立测试（不依赖 ./anthropic 模块）
// P2-3-1: 重构为 event type 路由表模式，降低 CC（37 → ≤ 5）

import {
  AuthError,
  type LLMError,
  type LLMEvent,
  ProviderError,
  RateLimitError,
  repairJson,
} from "./types"

// ============================================================================
// AnthropicStreamState — 流式状态（per-stream，隔离并发流）
// ============================================================================

export interface AnthropicStreamState {
  currentBlockType: string | null
  currentBlockIndex: number | null
  pending: Map<number, { id: string; name: string; arguments: string }>
  stopReason: string
}

/** 事件翻译器函数类型 */
type AnthropicEventTranslator = (
  ev: Record<string, unknown>,
  state: AnthropicStreamState,
) => LLMEvent[]

// ============================================================================
// 各 event type 的 translator 函数
// ============================================================================

// ── message_start: 提取 input/output token usage ──
function translateMessageStart(ev: Record<string, unknown>): LLMEvent[] {
  const usage = (ev["message"] as { usage?: { input_tokens?: number; output_tokens?: number } } | undefined)?.usage
  if (!usage) return []
  return [{ _tag: "Usage", inputTokens: usage.input_tokens ?? 0, outputTokens: usage.output_tokens ?? 0 }]
}

// ── content_block_start: 跟踪 block type/index，初始化 pending tool call ──
function translateContentBlockStart(ev: Record<string, unknown>, state: AnthropicStreamState): LLMEvent[] {
  const block = ev["content_block"] as { type: string; id?: string; name?: string } | undefined
  if (!block) return []
  state.currentBlockType = block.type
  state.currentBlockIndex = (ev["index"] as number | undefined) ?? null
  if (block.type === "tool_use" && state.currentBlockIndex !== null) {
    state.pending.set(state.currentBlockIndex, {
      id: block.id ?? "",
      name: block.name ?? "",
      arguments: "",
    })
  }
  return []
}

// ── content_block_delta: text_delta / thinking_delta / input_json_delta ──
function translateContentBlockDelta(ev: Record<string, unknown>, state: AnthropicStreamState): LLMEvent[] {
  const delta = ev["delta"] as
    | { type: string; text?: string; thinking?: string; partial_json?: string }
    | undefined
  if (!delta) return []
  if (delta.type === "text_delta" && delta.text) {
    return [{ _tag: "TextDelta", text: delta.text }]
  }
  if (delta.type === "thinking_delta" && delta.thinking) {
    return [{ _tag: "ThinkingDelta", text: delta.thinking }]
  }
  if (delta.type === "input_json_delta" && state.currentBlockIndex !== null) {
    const cur = state.pending.get(state.currentBlockIndex)
    if (cur) {
      state.pending.set(state.currentBlockIndex, {
        ...cur,
        arguments: cur.arguments + (delta.partial_json ?? ""),
      })
    }
  }
  return []
}

// ── content_block_stop: 完成 tool call，解析 arguments JSON ──
function translateContentBlockStop(_ev: Record<string, unknown>, state: AnthropicStreamState): LLMEvent[] {
  if (state.currentBlockType !== "tool_use" || state.currentBlockIndex === null) {
    state.currentBlockType = null
    state.currentBlockIndex = null
    return []
  }
  const tc = state.pending.get(state.currentBlockIndex)
  state.currentBlockType = null
  state.currentBlockIndex = null
  if (!tc) return []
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
  return [{ _tag: "ToolCall", id: tc.id, name: tc.name, arguments: args }]
}

// ── message_delta: stop_reason + output token usage ──
function translateMessageDelta(ev: Record<string, unknown>, state: AnthropicStreamState): LLMEvent[] {
  const delta = ev["delta"] as { stop_reason?: string } | undefined
  if (delta?.stop_reason) state.stopReason = delta.stop_reason
  const usage = ev["usage"] as { output_tokens?: number } | undefined
  if (!usage) return []
  return [{ _tag: "Usage", inputTokens: 0, outputTokens: usage.output_tokens ?? 0 }]
}

// ── message_stop: emit Done ──
function translateMessageStop(_ev: Record<string, unknown>, state: AnthropicStreamState): LLMEvent[] {
  return [{ _tag: "Done", stopReason: state.stopReason || "stop" }]
}

// ============================================================================
// 路由表 + 公共 API
// ============================================================================

/** event type → translator 路由表 */
const anthropicEventTranslators: Record<string, AnthropicEventTranslator> = {
  message_start: translateMessageStart,
  content_block_start: translateContentBlockStart,
  content_block_delta: translateContentBlockDelta,
  content_block_stop: translateContentBlockStop,
  message_delta: translateMessageDelta,
  message_stop: translateMessageStop,
}

/** 将 Anthropic SDK 流式事件转换为 LLMEvent 数组（对应 parseAnthropicFrame 的解析逻辑）。 */
export function translateAnthropicSdkEvent(
  ev: Record<string, unknown>,
  state: AnthropicStreamState,
): ReadonlyArray<LLMEvent> {
  const type = ev["type"] as string | undefined
  if (!type) return []
  return anthropicEventTranslators[type]?.(ev, state) ?? []
}

/** 创建 Anthropic SDK 事件流式状态（bedrock / vertex 共用）。 */
export function makeAnthropicStreamState(): AnthropicStreamState {
  return {
    currentBlockType: null,
    currentBlockIndex: null,
    pending: new Map<number, { id: string; name: string; arguments: string }>(),
    stopReason: "",
  }
}

// ============================================================================
// SDK 错误映射
// ============================================================================

/** 将 Anthropic SDK 错误映射为 LLMError（供 bedrock / vertex 共用）。 */
export function mapAnthropicSdkError(e: unknown, label: string): LLMError {
  if (e instanceof AuthError || e instanceof RateLimitError || e instanceof ProviderError) {
    return e
  }
  // Anthropic SDK 错误对象带 status 属性（APIError / AuthenticationError / RateLimitError）
  const status = (e as { status?: number } | null)?.status
  const msg = e instanceof Error ? e.message : String(e)
  if (status === 401 || status === 403) {
    return new AuthError({ message: `${label} 认证失败: ${msg}` })
  }
  if (status === 429) {
    return new RateLimitError({ message: `${label} 请求被限流: ${msg}`, retryAfterMs: 5000 })
  }
  return new ProviderError({ message: `${label} 请求失败: ${msg}` })
}
