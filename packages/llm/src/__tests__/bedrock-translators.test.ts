// packages/llm/src/__tests__/bedrock-translators.test.ts
// P2-3-2: bedrock translator 函数最小测试（每种 event type 1 个 happy path）
//
// 验证 translateAnthropicSdkEvent 的 6 种 event type 路由表：
// message_start / content_block_start / content_block_delta /
// content_block_stop / message_delta / message_stop

import { describe, it, expect } from "bun:test"
import { translateAnthropicSdkEvent, makeAnthropicStreamState } from "../anthropic-sdk-events"
import type { LLMEvent } from "../types"

describe("translateAnthropicSdkEvent — event type 路由表", () => {
  // ==========================================================================
  // message_start
  // ==========================================================================
  it("message_start: 提取 usage（input/output tokens）", () => {
    const state = makeAnthropicStreamState()
    const ev = {
      type: "message_start",
      message: { usage: { input_tokens: 100, output_tokens: 50 } },
    }
    const result = translateAnthropicSdkEvent(ev, state)
    expect(result).toHaveLength(1)
    expect(result[0]._tag).toBe("Usage")
    expect((result[0] as Extract<LLMEvent, { _tag: "Usage" }>).inputTokens).toBe(100)
    expect((result[0] as Extract<LLMEvent, { _tag: "Usage" }>).outputTokens).toBe(50)
  })

  it("message_start: 无 usage 字段时不 emit", () => {
    const state = makeAnthropicStreamState()
    const result = translateAnthropicSdkEvent({ type: "message_start", message: {} }, state)
    expect(result).toHaveLength(0)
  })

  // ==========================================================================
  // content_block_start
  // ==========================================================================
  it("content_block_start: tool_use 类型初始化 pending tool call", () => {
    const state = makeAnthropicStreamState()
    const ev = {
      type: "content_block_start",
      index: 0,
      content_block: { type: "tool_use", id: "call_123", name: "read_file" },
    }
    const result = translateAnthropicSdkEvent(ev, state)
    expect(result).toHaveLength(0) // content_block_start 不直接 emit events
    expect(state.currentBlockType).toBe("tool_use")
    expect(state.currentBlockIndex).toBe(0)
    expect(state.pending.get(0)).toEqual({ id: "call_123", name: "read_file", arguments: "" })
  })

  it("content_block_start: text 类型不初始化 pending", () => {
    const state = makeAnthropicStreamState()
    const ev = {
      type: "content_block_start",
      index: 1,
      content_block: { type: "text" },
    }
    translateAnthropicSdkEvent(ev, state)
    expect(state.currentBlockType).toBe("text")
    expect(state.pending.size).toBe(0)
  })

  // ==========================================================================
  // content_block_delta
  // ==========================================================================
  it("content_block_delta: text_delta → TextDelta event", () => {
    const state = makeAnthropicStreamState()
    const ev = {
      type: "content_block_delta",
      delta: { type: "text_delta", text: "Hello world" },
    }
    const result = translateAnthropicSdkEvent(ev, state)
    expect(result).toHaveLength(1)
    expect(result[0]._tag).toBe("TextDelta")
    expect((result[0] as Extract<LLMEvent, { _tag: "TextDelta" }>).text).toBe("Hello world")
  })

  it("content_block_delta: thinking_delta → ThinkingDelta event", () => {
    const state = makeAnthropicStreamState()
    const ev = {
      type: "content_block_delta",
      delta: { type: "thinking_delta", thinking: "Let me think..." },
    }
    const result = translateAnthropicSdkEvent(ev, state)
    expect(result).toHaveLength(1)
    expect(result[0]._tag).toBe("ThinkingDelta")
    expect((result[0] as Extract<LLMEvent, { _tag: "ThinkingDelta" }>).text).toBe("Let me think...")
  })

  it("content_block_delta: input_json_delta 累积 arguments", () => {
    const state = makeAnthropicStreamState()
    // 先初始化一个 tool_use block
    translateAnthropicSdkEvent(
      {
        type: "content_block_start",
        index: 0,
        content_block: { type: "tool_use", id: "call_1", name: "write_file" },
      },
      state,
    )
    // 发送两个 input_json_delta
    translateAnthropicSdkEvent(
      { type: "content_block_delta", delta: { type: "input_json_delta", partial_json: '{"path":' } },
      state,
    )
    translateAnthropicSdkEvent(
      { type: "content_block_delta", delta: { type: "input_json_delta", partial_json: '"/tmp/a"}' } },
      state,
    )
    // 验证累积
    expect(state.pending.get(0)?.arguments).toBe('{"path":"/tmp/a"}')
  })

  // ==========================================================================
  // content_block_stop
  // ==========================================================================
  it("content_block_stop: tool_use block → ToolCall event with parsed args", () => {
    const state = makeAnthropicStreamState()
    // 初始化 tool_use block + 累积 arguments
    translateAnthropicSdkEvent(
      {
        type: "content_block_start",
        index: 0,
        content_block: { type: "tool_use", id: "call_1", name: "read_file" },
      },
      state,
    )
    translateAnthropicSdkEvent(
      { type: "content_block_delta", delta: { type: "input_json_delta", partial_json: '{"path":"/tmp/test.txt"}' } },
      state,
    )
    // 发送 content_block_stop
    const result = translateAnthropicSdkEvent({ type: "content_block_stop", index: 0 }, state)
    expect(result).toHaveLength(1)
    expect(result[0]._tag).toBe("ToolCall")
    const toolCall = result[0] as Extract<LLMEvent, { _tag: "ToolCall" }>
    expect(toolCall.id).toBe("call_1")
    expect(toolCall.name).toBe("read_file")
    expect(toolCall.arguments).toEqual({ path: "/tmp/test.txt" })
    // 验证 state 被重置
    expect(state.currentBlockType).toBeNull()
    expect(state.currentBlockIndex).toBeNull()
  })

  it("content_block_stop: text block 不 emit ToolCall", () => {
    const state = makeAnthropicStreamState()
    translateAnthropicSdkEvent(
      { type: "content_block_start", index: 0, content_block: { type: "text" } },
      state,
    )
    const result = translateAnthropicSdkEvent({ type: "content_block_stop", index: 0 }, state)
    expect(result).toHaveLength(0)
  })

  // ==========================================================================
  // message_delta
  // ==========================================================================
  it("message_delta: stop_reason + output_tokens", () => {
    const state = makeAnthropicStreamState()
    const ev = {
      type: "message_delta",
      delta: { stop_reason: "end_turn" },
      usage: { output_tokens: 200 },
    }
    const result = translateAnthropicSdkEvent(ev, state)
    expect(result).toHaveLength(1)
    expect(result[0]._tag).toBe("Usage")
    expect((result[0] as Extract<LLMEvent, { _tag: "Usage" }>).outputTokens).toBe(200)
    expect(state.stopReason).toBe("end_turn")
  })

  // ==========================================================================
  // message_stop
  // ==========================================================================
  it("message_stop: emit Done with stopReason", () => {
    const state = makeAnthropicStreamState()
    state.stopReason = "end_turn"
    const result = translateAnthropicSdkEvent({ type: "message_stop" }, state)
    expect(result).toHaveLength(1)
    expect(result[0]._tag).toBe("Done")
    expect((result[0] as Extract<LLMEvent, { _tag: "Done" }>).stopReason).toBe("end_turn")
  })

  it("message_stop: 无 stopReason 时默认 'stop'", () => {
    const state = makeAnthropicStreamState()
    const result = translateAnthropicSdkEvent({ type: "message_stop" }, state)
    expect(result).toHaveLength(1)
    expect((result[0] as Extract<LLMEvent, { _tag: "Done" }>).stopReason).toBe("stop")
  })

  // ==========================================================================
  // 未知事件类型
  // ==========================================================================
  it("未知事件类型: 返回空数组", () => {
    const state = makeAnthropicStreamState()
    const result = translateAnthropicSdkEvent({ type: "unknown_event" }, state)
    expect(result).toHaveLength(0)
  })

  it("无 type 字段: 返回空数组", () => {
    const state = makeAnthropicStreamState()
    const result = translateAnthropicSdkEvent({ foo: "bar" }, state)
    expect(result).toHaveLength(0)
  })
})
