// packages/llm/src/__tests__/openai-compat.test.ts
// 测试 OpenAI 兼容 Provider 的消息格式转换、工具格式化、错误映射

import { describe, expect, it } from "bun:test"
import { Effect, Stream } from "effect"
import {
  convertMessagesForOpenAI,
  makeOpenAICompatLive,
  type OpenAICompatConfig,
} from "../openai-compat"
import { LLMProvider } from "../provider"

describe("convertMessagesForOpenAI", () => {
  it("应保留 system 消息在 messages 数组中", () => {
    const messages = [
      { role: "system", content: "You are a helpful assistant" },
      { role: "user", content: "Hello" },
    ]
    const result = convertMessagesForOpenAI(messages)
    expect(result).toHaveLength(2)
    expect(result[0]).toEqual({ role: "system", content: "You are a helpful assistant" })
  })

  it("应透传 provider-native 格式消息", () => {
    const nativeMsg = { role: "tool", tool_call_id: "tc-1", content: "result" }
    const messages = [{ role: "assistant", content: nativeMsg }]
    const result = convertMessagesForOpenAI(messages)
    expect(result).toHaveLength(1)
    expect(result[0]).toBe(nativeMsg)
  })

  it("应透传字符串 content", () => {
    const messages = [{ role: "user", content: "Hello world" }]
    const result = convertMessagesForOpenAI(messages)
    expect(result).toEqual([{ role: "user", content: "Hello world" }])
  })
})

describe("makeOpenAICompatLive", () => {
  const config: OpenAICompatConfig = {
    apiKey: "test-key",
    baseUrl: "http://localhost:9999",
  }

  it("创建的 service 应有正确的 id 和 toolResultRole", () => {
    const layer = makeOpenAICompatLive(config)
    Effect.gen(function* () {
      const svc = yield* LLMProvider
      expect(svc.id).toBe("openai-compat")
      expect(svc.toolResultRole).toBe("tool")
      expect(svc.apiVersion).toBe("v1")
    }).pipe(Effect.provide(layer), Effect.runPromise)
  })

  it("formatToolResult 应生成 OpenAI tool 消息格式", () => {
    const layer = makeOpenAICompatLive(config)
    Effect.gen(function* () {
      const svc = yield* LLMProvider
      const result = svc.formatToolResult("tool", "tc-1", "result text")
      expect(result).toEqual({
        role: "tool",
        tool_call_id: "tc-1",
        content: "result text",
      })
    }).pipe(Effect.provide(layer), Effect.runPromise)
  })

  it("formatAssistantMessage 无工具调用时应返回简单格式", () => {
    const layer = makeOpenAICompatLive(config)
    Effect.gen(function* () {
      const svc = yield* LLMProvider
      const result = svc.formatAssistantMessage("Hello", [])
      expect(result).toEqual({ role: "assistant", content: "Hello" })
    }).pipe(Effect.provide(layer), Effect.runPromise)
  })

  it("formatAssistantMessage 有工具调用时应包含 tool_calls", () => {
    const layer = makeOpenAICompatLive(config)
    Effect.gen(function* () {
      const svc = yield* LLMProvider
      const result = svc.formatAssistantMessage("Thinking", [
        { id: "tc-1", name: "read_file", arguments: { path: "/tmp/test" } },
      ]) as {
        role: string
        content: string
        tool_calls: Array<{
          id: string
          type: string
          function: { name: string; arguments: string }
        }>
      }
      expect(result.role).toBe("assistant")
      expect(result.content).toBe("Thinking")
      expect(result.tool_calls).toHaveLength(1)
      expect(result.tool_calls[0].id).toBe("tc-1")
      expect(result.tool_calls[0].type).toBe("function")
      expect(result.tool_calls[0].function.name).toBe("read_file")
      expect(JSON.parse(result.tool_calls[0].function.arguments)).toEqual({ path: "/tmp/test" })
    }).pipe(Effect.provide(layer), Effect.runPromise)
  })

  it("nativeTools 应透传数组格式的工具注册表", () => {
    const layer = makeOpenAICompatLive(config)
    Effect.gen(function* () {
      const svc = yield* LLMProvider
      const tools = [{ type: "function", function: { name: "test", description: "test", parameters: {} } }]
      expect(svc.nativeTools(tools)).toBe(tools)
    }).pipe(Effect.provide(layer), Effect.runPromise)
  })

  it("stream 应在 401 时返回 AuthError", async () => {
    const layer = makeOpenAICompatLive(config)
    const request = {
      model: { provider: "openai", model: "gpt-4" },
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
        const errors = JSON.stringify(result.cause)
        expect(errors).toContain("AuthError")
      }
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})
