// packages/llm/src/__tests__/anthropic.test.ts
// 测试 Anthropic Provider 的消息格式转换、工具格式化、错误映射

import { describe, expect, it } from "bun:test"
import { Effect, Layer, Stream } from "effect"
import {
  convertMessagesForAnthropic,
  makeAnthropicLive,
  type AnthropicConfig,
} from "../anthropic"
import { LLMProvider } from "../provider"
import { AuthError, ProviderError, RateLimitError } from "../types"

describe("convertMessagesForAnthropic", () => {
  it("应跳过 system 消息（system 是 Anthropic 顶层参数）", () => {
    const messages = [
      { role: "system", content: "You are a helpful assistant" },
      { role: "user", content: "Hello" },
    ]
    const result = convertMessagesForAnthropic(messages)
    expect(result).toHaveLength(1)
    expect(result[0]).toEqual({ role: "user", content: "Hello" })
  })

  it("应透传 provider-native 格式的消息（含 role 键的嵌套 dict）", () => {
    const nativeMsg = { role: "assistant", content: [{ type: "text", text: "Hi" }] }
    const messages = [
      { role: "assistant", content: nativeMsg },
      { role: "user", content: "Hello" },
    ]
    const result = convertMessagesForAnthropic(messages)
    expect(result).toHaveLength(2)
    expect(result[0]).toBe(nativeMsg)
  })

  it("应透传字符串 content", () => {
    const messages = [{ role: "user", content: "Hello world" }]
    const result = convertMessagesForAnthropic(messages)
    expect(result).toEqual([{ role: "user", content: "Hello world" }])
  })
})

describe("makeAnthropicLive", () => {
  const config: AnthropicConfig = {
    apiKey: "test-key",
    baseUrl: "http://localhost:9999",
  }

  it("创建的 service 应有正确的 id 和 toolResultRole", () => {
    const layer = makeAnthropicLive(config)
    Effect.gen(function* () {
      const svc = yield* LLMProvider
      expect(svc.id).toBe("anthropic")
      expect(svc.toolResultRole).toBe("user")
      expect(svc.apiVersion).toBe("v1")
    }).pipe(Effect.provide(layer), Effect.runPromise)
  })

  it("formatToolResult 应生成 Anthropic tool_result 格式", () => {
    const layer = makeAnthropicLive(config)
    Effect.gen(function* () {
      const svc = yield* LLMProvider
      const result = svc.formatToolResult("user", "tool-123", "result text")
      expect(result).toEqual({
        role: "user",
        content: [{
          type: "tool_result",
          tool_use_id: "tool-123",
          content: "result text",
        }],
      })
    }).pipe(Effect.provide(layer), Effect.runPromise)
  })

  it("formatToolResult 应在 Error 开头内容上设置 is_error", () => {
    const layer = makeAnthropicLive(config)
    Effect.gen(function* () {
      const svc = yield* LLMProvider
      const result = svc.formatToolResult("user", "tool-123", "Error: something failed") as {
        content: Array<{ is_error?: boolean }>
      }
      expect(result.content[0].is_error).toBe(true)
    }).pipe(Effect.provide(layer), Effect.runPromise)
  })

  it("formatAssistantMessage 应生成 text + tool_use blocks", () => {
    const layer = makeAnthropicLive(config)
    Effect.gen(function* () {
      const svc = yield* LLMProvider
      const result = svc.formatAssistantMessage("Hello", [
        { id: "tc-1", name: "read_file", arguments: { path: "/tmp/test" } },
      ]) as { role: string; content: Array<Record<string, unknown>> }
      expect(result.role).toBe("assistant")
      expect(result.content).toHaveLength(2)
      expect(result.content[0]).toEqual({ type: "text", text: "Hello" })
      expect(result.content[1]).toEqual({
        type: "tool_use",
        id: "tc-1",
        name: "read_file",
        input: { path: "/tmp/test" },
      })
    }).pipe(Effect.provide(layer), Effect.runPromise)
  })

  it("formatAssistantMessage 在无文本时应有空 content 数组", () => {
    const layer = makeAnthropicLive(config)
    Effect.gen(function* () {
      const svc = yield* LLMProvider
      const result = svc.formatAssistantMessage("", []) as { role: string; content: unknown[] }
      expect(result.role).toBe("assistant")
      expect(result.content).toHaveLength(0)
    }).pipe(Effect.provide(layer), Effect.runPromise)
  })

  it("nativeTools 应透传数组格式的工具注册表", () => {
    const layer = makeAnthropicLive(config)
    Effect.gen(function* () {
      const svc = yield* LLMProvider
      const tools = [{ name: "test", description: "test tool", input_schema: {} }]
      expect(svc.nativeTools(tools)).toBe(tools)
    }).pipe(Effect.provide(layer), Effect.runPromise)
  })

  it("stream 应在 401 时返回 AuthError", async () => {
    const layer = makeAnthropicLive(config)
    const request = {
      model: { provider: "anthropic", model: "claude-3-5-sonnet-20241022" },
      messages: [{ role: "user" as const, content: "Hello" }],
      systemPrompt: "",
      tools: [],
      stream: true,
      maxTokens: 1024,
      temperature: 0,
    } as import("../types.js").LLMRequest

    // Mock fetch
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async () => ({
      ok: false,
      status: 401,
      text: async () => "Unauthorized",
    }) as unknown as Response) as unknown as typeof fetch

    try {
      const result = await Effect.gen(function* () {
        const svc = yield* LLMProvider
        return yield* Stream.runCollect(svc.stream(request))
      }).pipe(Effect.provide(layer), Effect.runPromiseExit)

      expect(result._tag).toBe("Failure")
      if (result._tag === "Failure") {
        const error = result.cause
        // Effect error path - unwrap to find the actual error
        const errors = JSON.stringify(error)
        expect(errors).toContain("AuthError")
      }
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it("stream 应在 429 时返回 RateLimitError", async () => {
    const layer = makeAnthropicLive(config)
    const request = {
      model: { provider: "anthropic", model: "claude-3-5-sonnet-20241022" },
      messages: [{ role: "user" as const, content: "Hello" }],
      systemPrompt: "",
      tools: [],
      stream: true,
      maxTokens: 1024,
      temperature: 0,
    } as import("../types.js").LLMRequest

    const originalFetch = globalThis.fetch
    globalThis.fetch = (async () => ({
      ok: false,
      status: 429,
      text: async () => "Rate Limited",
    }) as unknown as Response) as unknown as typeof fetch

    try {
      const result = await Effect.gen(function* () {
        const svc = yield* LLMProvider
        return yield* Stream.runCollect(svc.stream(request))
      }).pipe(Effect.provide(layer), Effect.runPromiseExit)

      expect(result._tag).toBe("Failure")
      if (result._tag === "Failure") {
        const errors = JSON.stringify(result.cause)
        expect(errors).toContain("RateLimitError")
      }
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})
