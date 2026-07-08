// packages/cli/src/__tests__/llm-adapter.test.ts
// 测试 LLMProviderService → AgentLoop.Provider 适配器

import { describe, expect, it } from "bun:test"
import { Effect } from "effect"
import { adaptLLMProvider } from "../llm-adapter"
import type { LLMProviderService, LLMEvent, LLMRequest } from "@codepilot/llm"
import { agent } from "@codepilot/core"
type ToolCall = agent.ToolCall

// ============================================================================
// Mock LLMProviderService
// ============================================================================

function makeMockLLMProvider(events: LLMEvent[]): LLMProviderService {
  return {
    id: "test",
    apiVersion: "v1",
    toolResultRole: "user",
    stream: () => {
      throw new Error("not used")
    },
    generate: (_req: LLMRequest) => Effect.succeed(events),
    nativeTools: () => [],
    formatToolResult: () => ({}),
    formatAssistantMessage: (text: string, toolCalls: ReadonlyArray<ToolCall>) => ({
      role: "assistant",
      content: [{ type: "text", text }, ...toolCalls.map((tc) => ({ type: "tool_use", id: tc.id, name: tc.name, input: tc.arguments }))],
    }),
  }
}

// ============================================================================
// Tests
// ============================================================================

describe("adaptLLMProvider", () => {
  const config = { model: "claude-3-5-sonnet-20241022", provider: "anthropic" }

  it("chat 应将 TextDelta 事件累积为 ProviderResponse.text", async () => {
    const events: LLMEvent[] = [
      { _tag: "TextDelta", text: "Hello " },
      { _tag: "TextDelta", text: "world" },
      { _tag: "Done", stopReason: "stop" },
    ]
    const provider = adaptLLMProvider(makeMockLLMProvider(events), config)

    const result = await Effect.runPromise(
      provider.chat({
        messages: [{ role: "user", content: "hi" }],
        systemPrompt: "",
        tools: [],
      }),
    )

    expect(result.text).toBe("Hello world")
    expect(result.stopReason).toBe("stop")
    expect(result.toolCalls).toHaveLength(0)
  })

  it("chat 应将 ThinkingDelta 事件累积为 ProviderResponse.thinking", async () => {
    const events: LLMEvent[] = [
      { _tag: "ThinkingDelta", text: "Let me think..." },
      { _tag: "TextDelta", text: "Answer" },
      { _tag: "Done", stopReason: "stop" },
    ]
    const provider = adaptLLMProvider(makeMockLLMProvider(events), config)

    const result = await Effect.runPromise(
      provider.chat({
        messages: [{ role: "user", content: "hi" }],
        systemPrompt: "",
        tools: [],
      }),
    )

    expect(result.thinking).toBe("Let me think...")
    expect(result.text).toBe("Answer")
  })

  it("chat 应将 ToolCall 事件收集为 ProviderResponse.toolCalls", async () => {
    const events: LLMEvent[] = [
      { _tag: "ToolCall", id: "tc-1", name: "read_file", arguments: { path: "/tmp/test" } },
      { _tag: "ToolCall", id: "tc-2", name: "write_file", arguments: { path: "/tmp/out", content: "hello" } },
      { _tag: "Done", stopReason: "tool_calls" },
    ]
    const provider = adaptLLMProvider(makeMockLLMProvider(events), config)

    const result = await Effect.runPromise(
      provider.chat({
        messages: [{ role: "user", content: "do something" }],
        systemPrompt: "",
        tools: [],
      }),
    )

    expect(result.toolCalls).toHaveLength(2)
    expect(result.toolCalls[0].id).toBe("tc-1")
    expect(result.toolCalls[0].name).toBe("read_file")
    expect(result.toolCalls[0].arguments).toEqual({ path: "/tmp/test" })
    expect(result.toolCalls[1].name).toBe("write_file")
    expect(result.stopReason).toBe("tool_calls")
  })

  it("chat 应将 Usage 事件累积为 ProviderResponse.usage", async () => {
    const events: LLMEvent[] = [
      { _tag: "Usage", inputTokens: 100, outputTokens: 50 },
      { _tag: "Usage", inputTokens: 0, outputTokens: 30 },
      { _tag: "TextDelta", text: "done" },
      { _tag: "Done", stopReason: "stop" },
    ]
    const provider = adaptLLMProvider(makeMockLLMProvider(events), config)

    const result = await Effect.runPromise(
      provider.chat({
        messages: [{ role: "user", content: "hi" }],
        systemPrompt: "",
        tools: [],
      }),
    )

    expect(result.usage.inputTokens).toBe(100)
    expect(result.usage.outputTokens).toBe(80)
  })

  it("chat 应在 LLM 错误时返回 AgentLoopError", async () => {
    const errorProvider: LLMProviderService = {
      ...makeMockLLMProvider([]),
      generate: () => Effect.fail(new Error("API down") as never),
    }
    const provider = adaptLLMProvider(errorProvider, config)

    const result = await Effect.runPromiseExit(
      provider.chat({
        messages: [{ role: "user", content: "hi" }],
        systemPrompt: "",
        tools: [],
      }),
    )

    expect(result._tag).toBe("Failure")
  })

  it("formatAssistantMessage 应委托给 LLM provider 并返回 JSON 字符串", () => {
    const provider = adaptLLMProvider(makeMockLLMProvider([]), config)
    const result = provider.formatAssistantMessage("Hello", [
      { id: "tc-1", name: "read_file", arguments: { path: "/tmp" } },
    ])

    expect(typeof result).toBe("string")
    const parsed = JSON.parse(result)
    expect(parsed.role).toBe("assistant")
    expect(parsed.content).toHaveLength(2)
    expect(parsed.content[0]).toEqual({ type: "text", text: "Hello" })
    expect(parsed.content[1]).toEqual({
      type: "tool_use",
      id: "tc-1",
      name: "read_file",
      input: { path: "/tmp" },
    })
  })

  it("chat 应将 systemPrompt 和 tools 传递给 LLMRequest", async () => {
    let capturedRequest: LLMRequest | null = null
    const capturingProvider: LLMProviderService = {
      ...makeMockLLMProvider([{ _tag: "Done", stopReason: "stop" }]),
      generate: (req: LLMRequest) => {
        capturedRequest = req
        return Effect.succeed([{ _tag: "Done", stopReason: "stop" }])
      },
    }
    const provider = adaptLLMProvider(capturingProvider, config)

    await Effect.runPromise(
      provider.chat({
        messages: [{ role: "user", content: "hi" }],
        systemPrompt: "You are helpful",
        tools: [{ name: "test_tool", description: "test", input_schema: {} }],
      }),
    )

    expect(capturedRequest).not.toBeNull()
    expect(capturedRequest!.systemPrompt).toBe("You are helpful")
    expect(capturedRequest!.tools).toHaveLength(1)
    expect(capturedRequest!.model.model).toBe("claude-3-5-sonnet-20241022")
  })
})
