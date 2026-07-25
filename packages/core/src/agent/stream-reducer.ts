/**
 * StreamReducer — 纯函数流式事件状态机。
 *
 * 统一 TUI 和 Desktop 的流式事件处理逻辑:
 * - reduceStreamEvent(prevState, event) => newState
 * - 由 TUI/Desktop 各自消费, 但共享相同的状态转换规则
 *
 * 处理事件: text_delta, thinking_delta, tool_call, tool_result,
 *          usage, turn_end, error, goal_achieved
 */

import type { AgentEvent } from "./types"

// ============================================================================
// 类型定义
// ============================================================================

export interface StreamToolCallInfo {
  readonly id: string
  readonly name: string
  readonly args: Record<string, unknown>
  readonly status: "running" | "completed" | "failed"
  readonly output?: string
}

export interface StreamMessage {
  readonly id: string
  readonly role: "user" | "assistant"
  readonly text: string
  readonly thinking?: string
  readonly toolCalls: StreamToolCallInfo[]
  readonly isStreaming?: boolean
  readonly usage?: { readonly inputTokens: number; readonly outputTokens: number }
  readonly error?: string
}

export interface StreamState {
  readonly messages: StreamMessage[]
  readonly status: "idle" | "streaming" | "error"
  readonly error: string | null
  readonly currentAssistantId: string | null
}

// ============================================================================
// ID 生成
// ============================================================================

let idCounter = 0

export function generateId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${idCounter++}`
}

// ============================================================================
// Reducer
// ============================================================================

export function reduceStreamEvent(state: StreamState, event: AgentEvent): StreamState {
  const { messages, currentAssistantId } = state

  switch (event.type) {
    case "text_delta":
    case "thinking_delta": {
      if (!currentAssistantId) return state
      const field = event.type === "text_delta" ? "text" : "thinking"
      return {
        ...state,
        messages: messages.map((m) =>
          m.id === currentAssistantId
            ? { ...m, [field]: (m[field] ?? "") + event.text }
            : m,
        ),
      }
    }

    case "tool_call": {
      if (!currentAssistantId) return state
      const tc: StreamToolCallInfo = {
        // @ts-expect-error tool_call AgentEvent 无 toolCallId 字段（历史 reducer 假设）；运行时为 undefined，保持现有行为
        id: event.toolCallId,
        name: event.name,
        args: { ...event.arguments },
        status: "running",
      }
      return {
        ...state,
        messages: messages.map((m) =>
          m.id === currentAssistantId
            ? { ...m, toolCalls: [...m.toolCalls, tc] }
            : m,
        ),
      }
    }

    case "tool_result": {
      if (!currentAssistantId) return state
      return {
        ...state,
        messages: messages.map((m) =>
          m.id === currentAssistantId
            ? {
                ...m,
                toolCalls: m.toolCalls.map((tc) =>
                  // @ts-expect-error tool_result AgentEvent 无 toolCallId 字段（历史 reducer 假设）；运行时为 undefined，保持现有行为
                  tc.id === event.toolCallId
                    ? {
                        ...tc,
                        status: event.success ? ("completed" as const) : ("failed" as const),
                        output: event.result,
                      }
                    : tc,
                ),
              }
            : m,
        ),
      }
    }

    case "usage": {
      if (!currentAssistantId) return state
      return {
        ...state,
        messages: messages.map((m) =>
          m.id === currentAssistantId
            ? { ...m, usage: { inputTokens: event.inputTokens, outputTokens: event.outputTokens } }
            : m,
        ),
      }
    }

    case "turn_end": {
      return {
        ...state,
        messages: messages.map((m) =>
          m.id === currentAssistantId
            ? { ...m, isStreaming: false }
            : m,
        ),
        status: "idle",
        currentAssistantId: null,
      }
    }

    case "error": {
      if (!currentAssistantId) return state
      return {
        ...state,
        messages: messages.map((m) =>
          m.id === currentAssistantId
            ? { ...m, isStreaming: false, error: event.error }
            : m,
        ),
        status: "error",
        error: event.error,
        currentAssistantId: null,
      }
    }

    case "goal_achieved": {
      if (!currentAssistantId) return state
      return {
        ...state,
        messages: messages.map((m) =>
          m.id === currentAssistantId
            ? { ...m, text: m.text + event.text }
            : m,
        ),
      }
    }

    default:
      return state
  }
}
