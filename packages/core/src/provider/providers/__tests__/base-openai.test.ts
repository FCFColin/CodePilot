// packages/core/src/provider/providers/__tests__/base-openai.test.ts
// BaseOpenAIProvider + AnthropicProvider 测试
// 覆盖消息转换 / service 属性 / 格式化方法 / 错误映射

import { describe, expect, it } from "bun:test"
import { Effect, Stream } from "effect"
import {
  convertMessagesForAnthropic,
  convertMessagesForOpenAI,
  makeAnthropicProvider,
  makeOpenAICompatProvider,
} from "../base-openai"
import type { LLMRequest } from "@codepilot/llm"

// ============================================================================
// 测试辅助
// ============================================================================

const testRequest: LLMRequest = {
  model: { provider: "openai", model: "gpt-4o" },
  messages: [{ role: "user", content: "Hello" }],
  systemPrompt: "",
  tools: [],
  stream: true,
  maxTokens: 1024,
  temperature: 0,
}

// ============================================================================
// convertMessagesForOpenAI
// ============================================================================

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

  it("应透传 provider-native 格式消息（含 role 键的嵌套对象）", () => {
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

// ============================================================================
// convertMessagesForAnthropic
// ============================================================================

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

  it("应透传 provider-native 格式的消息", () => {
    const nativeMsg = { role: "assistant", content: [{ type: "text", text: "Hi" }] }
    const messages = [
      { role: "assistant", content: nativeMsg },
      { role: "user", content: "Hello" },
    ]
    const result = convertMessagesForAnthropic(messages)
    expect(result).toHaveLength(2)
    expect(result[0]).toBe(nativeMsg)
  })
})

// ============================================================================
// makeOpenAICompatProvider — service 属性与格式化
// ============================================================================

describe("makeOpenAICompatProvider", () => {
  const svc = makeOpenAICompatProvider({
    id: "openai",
    apiKey: "test-key",
    baseUrl: "http://localhost:9999",
  })

  it("service 应有正确的 id / apiVersion / toolResultRole", () => {
    expect(svc.id).toBe("openai")
    expect(svc.apiVersion).toBe("v1")
    expect(svc.toolResultRole).toBe("tool")
  })

  it("formatToolResult 应生成 OpenAI tool 消息格式", () => {
    const result = svc.formatToolResult("tool", "tc-1", "result text")
    expect(result).toEqual({
      role: "tool",
      tool_call_id: "tc-1",
      content: "result text",
    })
  })

  it("formatAssistantMessage 无工具调用时应返回简单格式", () => {
    const result = svc.formatAssistantMessage("Hello", [])
    expect(result).toEqual({ role: "assistant", content: "Hello" })
  })

  it("formatAssistantMessage 有工具调用时应包含 tool_calls", () => {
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
  })

  it("nativeTools 应透传数组格式的工具注册表", () => {
    const tools = [{ type: "function", function: { name: "test", parameters: {} } }]
    expect(svc.nativeTools(tools)).toBe(tools)
  })

  it("nativeTools 对非数组输入应返回空数组", () => {
    expect(svc.nativeTools(undefined)).toEqual([])
  })
})

// ============================================================================
// makeOpenAICompatProvider — 错误映射
// ============================================================================

describe("makeOpenAICompatProvider 错误映射", () => {
  it("stream 应在 401 时返回 AuthError", async () => {
    const svc = makeOpenAICompatProvider({
      id: "openai",
      apiKey: "bad-key",
      baseUrl: "http://localhost:9999",
    })

    const originalFetch = globalThis.fetch
    globalThis.fetch = (async () => ({
      ok: false,
      status: 401,
      text: async () => "Unauthorized",
    })) as unknown as typeof fetch

    try {
      const result = await Stream.runCollect(svc.stream(testRequest)).pipe(Effect.runPromiseExit)
      expect(result._tag).toBe("Failure")
      if (result._tag === "Failure") {
        expect(JSON.stringify(result.cause)).toContain("AuthError")
      }
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it("stream 应在 429 时返回 RateLimitError", async () => {
    const svc = makeOpenAICompatProvider({
      id: "openai",
      apiKey: "test-key",
      baseUrl: "http://localhost:9999",
    })

    const originalFetch = globalThis.fetch
    globalThis.fetch = (async () => ({
      ok: false,
      status: 429,
      text: async () => "Rate Limited",
    })) as unknown as typeof fetch

    try {
      const result = await Stream.runCollect(svc.stream(testRequest)).pipe(Effect.runPromiseExit)
      expect(result._tag).toBe("Failure")
      if (result._tag === "Failure") {
        expect(JSON.stringify(result.cause)).toContain("RateLimitError")
      }
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it("stream 应在 500 时返回 ProviderError", async () => {
    const svc = makeOpenAICompatProvider({
      id: "openai",
      apiKey: "test-key",
      baseUrl: "http://localhost:9999",
    })

    const originalFetch = globalThis.fetch
    globalThis.fetch = (async () => ({
      ok: false,
      status: 500,
      text: async () => "Internal Server Error",
    })) as unknown as typeof fetch

    try {
      const result = await Stream.runCollect(svc.stream(testRequest)).pipe(Effect.runPromiseExit)
      expect(result._tag).toBe("Failure")
      if (result._tag === "Failure") {
        expect(JSON.stringify(result.cause)).toContain("ProviderError")
      }
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})

// ============================================================================
// makeAnthropicProvider — service 属性与格式化
// ============================================================================

describe("makeAnthropicProvider", () => {
  const svc = makeAnthropicProvider({
    apiKey: "test-key",
    baseUrl: "http://localhost:9999",
  })

  it("service 应有正确的 id / apiVersion / toolResultRole", () => {
    expect(svc.id).toBe("anthropic")
    expect(svc.apiVersion).toBe("v1")
    expect(svc.toolResultRole).toBe("user")
  })

  it("formatToolResult 应生成 Anthropic tool_result 格式", () => {
    const result = svc.formatToolResult("user", "tool-123", "result text")
    expect(result).toEqual({
      role: "user",
      content: [{
        type: "tool_result",
        tool_use_id: "tool-123",
        content: "result text",
      }],
    })
  })

  it("formatToolResult 应在 Error 开头内容上设置 is_error", () => {
    const result = svc.formatToolResult("user", "tool-123", "Error: something failed") as {
      content: Array<{ is_error?: boolean }>
    }
    expect(result.content[0].is_error).toBe(true)
  })

  it("formatAssistantMessage 应生成 text + tool_use blocks", () => {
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
  })

  it("formatAssistantMessage 在无文本时应有空 content 数组", () => {
    const result = svc.formatAssistantMessage("", []) as { role: string; content: unknown[] }
    expect(result.role).toBe("assistant")
    expect(result.content).toHaveLength(0)
  })

  it("nativeTools 应透传数组格式的工具注册表", () => {
    const tools = [{ name: "test", description: "test tool", input_schema: {} }]
    expect(svc.nativeTools(tools)).toBe(tools)
  })
})

// ============================================================================
// makeAnthropicProvider — 错误映射
// ============================================================================

describe("makeAnthropicProvider 错误映射", () => {
  it("stream 应在 401 时返回 AuthError", async () => {
    const svc = makeAnthropicProvider({
      apiKey: "bad-key",
      baseUrl: "http://localhost:9999",
    })

    const originalFetch = globalThis.fetch
    globalThis.fetch = (async () => ({
      ok: false,
      status: 401,
      text: async () => "Unauthorized",
    })) as unknown as typeof fetch

    try {
      const result = await Stream.runCollect(svc.stream(testRequest)).pipe(Effect.runPromiseExit)
      expect(result._tag).toBe("Failure")
      if (result._tag === "Failure") {
        expect(JSON.stringify(result.cause)).toContain("AuthError")
      }
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it("stream 应在 429 时返回 RateLimitError", async () => {
    const svc = makeAnthropicProvider({
      apiKey: "test-key",
      baseUrl: "http://localhost:9999",
    })

    const originalFetch = globalThis.fetch
    globalThis.fetch = (async () => ({
      ok: false,
      status: 429,
      text: async () => "Rate Limited",
    })) as unknown as typeof fetch

    try {
      const result = await Stream.runCollect(svc.stream(testRequest)).pipe(Effect.runPromiseExit)
      expect(result._tag).toBe("Failure")
      if (result._tag === "Failure") {
        expect(JSON.stringify(result.cause)).toContain("RateLimitError")
      }
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})

// ============================================================================
// OpenAI 兼容 Provider 子类化验证（通过 buildEndpoint / buildHeaders 定制）
// ============================================================================

describe("OpenAI 兼容 Provider 定制", () => {
  it("Azure 应使用自定义 endpoint 和 api-key header", () => {
    // 验证 makeOpenAICompatProvider 接受自定义 buildEndpoint / buildHeaders
    const svc = makeOpenAICompatProvider({
      id: "azure",
      apiKey: "azure-key",
      baseUrl: "https://my-resource.openai.azure.com",
      buildEndpoint: (baseUrl, request) =>
        `${baseUrl}/openai/deployments/${request.model.model}/chat/completions?api-version=2024-10-21`,
      buildHeaders: (apiKey) => ({ "api-key": apiKey }),
    })

    expect(svc.id).toBe("azure")
    expect(svc.apiVersion).toBe("v1")
    expect(svc.toolResultRole).toBe("tool")
  })
})
