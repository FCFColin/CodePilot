// packages/core/src/provider/providers/__tests__/mock.test.ts
// Mock Provider 完整测试 — 覆盖 service 属性 / 流式 / 非流式 / 自定义响应 / 工具调用

import { describe, expect, it } from "bun:test"
import { Effect, Stream } from "effect"
import {
  DEFAULT_MOCK_RESPONSE,
  makeMockProvider,
  makeMockProviderWithResponse,
  mockFactory,
  parseMockBaseUrl,
  readMockEnv,
  resolveMockResponse,
  type MockResponse,
} from "../mock"
import type { LLMEvent, LLMRequest } from "@codepilot/llm"
import { DEFAULT_PROVIDER_CONFIG, type ProviderConfig } from "../../types"

// ============================================================================
// 测试辅助
// ============================================================================

const testRequest: LLMRequest = {
  model: { provider: "mock", model: "mock-model" },
  messages: [{ role: "user", content: "Hello" }],
  systemPrompt: "",
  tools: [],
  stream: true,
  maxTokens: 1024,
  temperature: 0,
}

// ============================================================================
// makeMockProvider — 默认响应
// ============================================================================

describe("makeMockProvider (默认响应)", () => {
  it("service 应有正确的 id / apiVersion / toolResultRole", () => {
    const svc = makeMockProvider()
    expect(svc.id).toBe("mock")
    expect(svc.apiVersion).toBe("v1")
    expect(svc.toolResultRole).toBe("tool")
  })

  it("stream 应返回 TextDelta → Usage → Done 事件序列", async () => {
    const svc = makeMockProvider()
    const events = await Stream.runCollect(svc.stream(testRequest)).pipe(Effect.runPromise)
    const arr = Array.from(events)

    expect(arr).toHaveLength(3)
    expect(arr[0]).toEqual({ _tag: "TextDelta", text: "Hello from mock provider" })
    expect(arr[1]).toEqual({ _tag: "Usage", inputTokens: 10, outputTokens: 20 })
    expect(arr[2]).toEqual({ _tag: "Done", stopReason: "stop" })
  })

  it("generate 应返回与 stream 相同的事件数组", async () => {
    const svc = makeMockProvider()
    const events = await svc.generate(testRequest).pipe(Effect.runPromise)

    expect(events).toHaveLength(3)
    expect(events[0]).toEqual({ _tag: "TextDelta", text: "Hello from mock provider" })
    expect(events[1]).toEqual({ _tag: "Usage", inputTokens: 10, outputTokens: 20 })
    expect(events[2]).toEqual({ _tag: "Done", stopReason: "stop" })
  })

  it("stream 对不同 request 返回相同固定响应", async () => {
    const svc = makeMockProvider()
    const otherRequest: LLMRequest = {
      ...testRequest,
      messages: [{ role: "user", content: "Different question" }],
    }
    const events1 = await Stream.runCollect(svc.stream(testRequest)).pipe(Effect.runPromise)
    const events2 = await Stream.runCollect(svc.stream(otherRequest)).pipe(Effect.runPromise)

    expect(Array.from(events1)).toEqual(Array.from(events2))
  })
})

// ============================================================================
// makeMockProviderWithResponse — 自定义响应
// ============================================================================

describe("makeMockProviderWithResponse (自定义响应)", () => {
  it("应支持自定义文本", async () => {
    const response: MockResponse = {
      text: "Custom response text",
      withUsage: false,
      stopReason: "length",
    }
    const svc = makeMockProviderWithResponse(response)
    const events = await svc.generate(testRequest).pipe(Effect.runPromise)

    expect(events).toHaveLength(2)
    expect(events[0]).toEqual({ _tag: "TextDelta", text: "Custom response text" })
    expect(events[1]).toEqual({ _tag: "Done", stopReason: "length" })
  })

  it("应支持自定义 Usage token 数", async () => {
    const response: MockResponse = {
      text: "test",
      withUsage: true,
      inputTokens: 100,
      outputTokens: 200,
      stopReason: "stop",
    }
    const svc = makeMockProviderWithResponse(response)
    const events = await svc.generate(testRequest).pipe(Effect.runPromise)

    expect(events).toHaveLength(3)
    expect(events[1]).toEqual({ _tag: "Usage", inputTokens: 100, outputTokens: 200 })
  })

  it("应支持模拟工具调用", async () => {
    const response: MockResponse = {
      text: "Calling tool",
      withUsage: false,
      toolCalls: [
        { id: "tc-1", name: "read_file", arguments: { path: "/tmp/test" } },
        { id: "tc-2", name: "write_file", arguments: { path: "/tmp/out", content: "data" } },
      ],
      stopReason: "tool_calls",
    }
    const svc = makeMockProviderWithResponse(response)
    const events = await svc.generate(testRequest).pipe(Effect.runPromise)

    expect(events).toHaveLength(4)
    expect(events[0]).toEqual({ _tag: "TextDelta", text: "Calling tool" })
    expect(events[1]).toEqual({
      _tag: "ToolCall",
      id: "tc-1",
      name: "read_file",
      arguments: { path: "/tmp/test" },
    })
    expect(events[2]).toEqual({
      _tag: "ToolCall",
      id: "tc-2",
      name: "write_file",
      arguments: { path: "/tmp/out", content: "data" },
    })
    expect(events[3]).toEqual({ _tag: "Done", stopReason: "tool_calls" })
  })

  it("应支持仅工具调用无文本", async () => {
    const response: MockResponse = {
      withUsage: false,
      toolCalls: [{ id: "tc-1", name: "bash", arguments: { cmd: "ls" } }],
      stopReason: "tool_calls",
    }
    const svc = makeMockProviderWithResponse(response)
    const events = await svc.generate(testRequest).pipe(Effect.runPromise)

    expect(events).toHaveLength(2)
    expect(events[0]).toEqual({
      _tag: "ToolCall",
      id: "tc-1",
      name: "bash",
      arguments: { cmd: "ls" },
    })
  })

  it("应支持空响应（仅 Done）", async () => {
    const response: MockResponse = {
      withUsage: false,
      stopReason: "stop",
    }
    const svc = makeMockProviderWithResponse(response)
    const events = await svc.generate(testRequest).pipe(Effect.runPromise)

    expect(events).toHaveLength(1)
    expect(events[0]).toEqual({ _tag: "Done", stopReason: "stop" })
  })
})

// ============================================================================
// formatToolResult / formatAssistantMessage / nativeTools
// ============================================================================

describe("Mock Provider 格式化方法", () => {
  it("formatToolResult 应生成 OpenAI tool 消息格式", () => {
    const svc = makeMockProvider()
    const result = svc.formatToolResult("tool", "tc-1", "result text")
    expect(result).toEqual({
      role: "tool",
      tool_call_id: "tc-1",
      content: "result text",
    })
  })

  it("formatAssistantMessage 无工具调用时应返回简单格式", () => {
    const svc = makeMockProvider()
    const result = svc.formatAssistantMessage("Hello", [])
    expect(result).toEqual({ role: "assistant", content: "Hello" })
  })

  it("formatAssistantMessage 有工具调用时应包含 tool_calls", () => {
    const svc = makeMockProvider()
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
    const svc = makeMockProvider()
    const tools = [{ type: "function", function: { name: "test", parameters: {} } }]
    expect(svc.nativeTools(tools)).toBe(tools)
  })

  it("nativeTools 对非数组输入应返回空数组", () => {
    const svc = makeMockProvider()
    expect(svc.nativeTools(undefined)).toEqual([])
    expect(svc.nativeTools(null)).toEqual([])
  })
})

// ============================================================================
// DEFAULT_MOCK_RESPONSE 常量
// ============================================================================

describe("DEFAULT_MOCK_RESPONSE", () => {
  it("应包含默认文本", () => {
    expect(DEFAULT_MOCK_RESPONSE.text).toBe("Hello from mock provider")
  })

  it("应启用 Usage", () => {
    expect(DEFAULT_MOCK_RESPONSE.withUsage).toBe(true)
  })

  it("应有默认 token 数", () => {
    expect(DEFAULT_MOCK_RESPONSE.inputTokens).toBe(10)
    expect(DEFAULT_MOCK_RESPONSE.outputTokens).toBe(20)
  })

  it("应有默认 stopReason", () => {
    expect(DEFAULT_MOCK_RESPONSE.stopReason).toBe("stop")
  })
})

// ============================================================================
// T4.3 (#89) mockFactory 真实接入测试
// ============================================================================

function makeMockConfig(baseUrl: string): ProviderConfig {
  return {
    ...DEFAULT_PROVIDER_CONFIG,
    type: "mock",
    baseUrl,
    model: "mock-model",
  }
}

describe("T4.3 #89 mockFactory 真实接入", () => {
  describe("parseMockBaseUrl", () => {
    it("应从 mock:// baseUrl 提取 text 参数", () => {
      const r = parseMockBaseUrl("mock://?text=Hello%20World")
      expect(r.text).toBe("Hello World")
    })

    it("应提取 inputTokens / outputTokens 数值", () => {
      const r = parseMockBaseUrl("mock://?inputTokens=100&outputTokens=200")
      expect(r.inputTokens).toBe(100)
      expect(r.outputTokens).toBe(200)
    })

    it("应提取 stopReason", () => {
      const r = parseMockBaseUrl("mock://?stopReason=length")
      expect(r.stopReason).toBe("length")
    })

    it("应解析 withUsage=true / withUsage=false", () => {
      expect(parseMockBaseUrl("mock://?withUsage=true").withUsage).toBe(true)
      expect(parseMockBaseUrl("mock://?withUsage=false").withUsage).toBe(false)
      expect(parseMockBaseUrl("mock://?withUsage=1").withUsage).toBe(true)
      expect(parseMockBaseUrl("mock://?withUsage=0").withUsage).toBe(false)
    })

    it("应解析 toolCalls JSON 数组", () => {
      const tc = encodeURIComponent(
        JSON.stringify([{ id: "tc-1", name: "read", arguments: { path: "/x" } }]),
      )
      const r = parseMockBaseUrl(`mock://?toolCalls=${tc}`)
      expect(r.toolCalls).toBeDefined()
      expect(r.toolCalls).toHaveLength(1)
      expect(r.toolCalls?.[0]?.id).toBe("tc-1")
      expect(r.toolCalls?.[0]?.name).toBe("read")
    })

    it("对非 mock: 协议应返回空对象", () => {
      expect(parseMockBaseUrl("http://localhost:11434")).toEqual({})
      expect(parseMockBaseUrl("https://api.openai.com")).toEqual({})
    })

    it("对无 query 的 mock:// baseUrl 应返回空对象", () => {
      expect(parseMockBaseUrl("mock://default")).toEqual({})
      expect(parseMockBaseUrl("mock:")).toEqual({})
    })

    it("对无效的 inputTokens 应忽略", () => {
      expect(parseMockBaseUrl("mock://?inputTokens=abc").inputTokens).toBeUndefined()
      expect(parseMockBaseUrl("mock://?inputTokens=-5").inputTokens).toBeUndefined()
    })

    it("对无效的 toolCalls JSON 应忽略", () => {
      const r = parseMockBaseUrl("mock://?toolCalls=not-json")
      expect(r.toolCalls).toBeUndefined()
    })

    it("对空字符串应返回空对象", () => {
      expect(parseMockBaseUrl("")).toEqual({})
    })
  })

  describe("readMockEnv", () => {
    it("应从环境变量读取 text", () => {
      const r = readMockEnv({ CODEPILOT_MOCK_TEXT: "from env" })
      expect(r.text).toBe("from env")
    })

    it("应读取 inputTokens / outputTokens 数值", () => {
      const r = readMockEnv({
        CODEPILOT_MOCK_INPUT_TOKENS: "50",
        CODEPILOT_MOCK_OUTPUT_TOKENS: "60",
      })
      expect(r.inputTokens).toBe(50)
      expect(r.outputTokens).toBe(60)
    })

    it("应解析 withUsage true/false", () => {
      expect(readMockEnv({ CODEPILOT_MOCK_WITH_USAGE: "true" }).withUsage).toBe(true)
      expect(readMockEnv({ CODEPILOT_MOCK_WITH_USAGE: "false" }).withUsage).toBe(false)
      expect(readMockEnv({ CODEPILOT_MOCK_WITH_USAGE: "1" }).withUsage).toBe(true)
      expect(readMockEnv({ CODEPILOT_MOCK_WITH_USAGE: "0" }).withUsage).toBe(false)
    })

    it("应读取 stopReason", () => {
      const r = readMockEnv({ CODEPILOT_MOCK_STOP_REASON: "tool_calls" })
      expect(r.stopReason).toBe("tool_calls")
    })

    it("应解析 toolCalls JSON", () => {
      const r = readMockEnv({
        CODEPILOT_MOCK_TOOL_CALLS: JSON.stringify([
          { id: "tc-1", name: "bash", arguments: { cmd: "ls" } },
        ]),
      })
      expect(r.toolCalls).toHaveLength(1)
      expect(r.toolCalls?.[0]?.name).toBe("bash")
    })

    it("对空字符串环境变量应忽略", () => {
      const r = readMockEnv({
        CODEPILOT_MOCK_TEXT: "",
        CODEPILOT_MOCK_INPUT_TOKENS: "",
        CODEPILOT_MOCK_WITH_USAGE: "",
      })
      expect(r.text).toBeUndefined()
      expect(r.inputTokens).toBeUndefined()
      expect(r.withUsage).toBeUndefined()
    })

    it("对无效数值应忽略", () => {
      const r = readMockEnv({ CODEPILOT_MOCK_INPUT_TOKENS: "not-a-number" })
      expect(r.inputTokens).toBeUndefined()
    })

    it("对无效 toolCalls JSON 应忽略", () => {
      const r = readMockEnv({ CODEPILOT_MOCK_TOOL_CALLS: "invalid json" })
      expect(r.toolCalls).toBeUndefined()
    })

    it("对空 env 应返回空对象", () => {
      expect(readMockEnv({})).toEqual({})
    })
  })

  describe("resolveMockResponse (三层合并)", () => {
    it("无 baseUrl + 空 env → 返回 DEFAULT_MOCK_RESPONSE", () => {
      const r = resolveMockResponse(undefined, {})
      expect(r.text).toBe(DEFAULT_MOCK_RESPONSE.text)
      expect(r.inputTokens).toBe(DEFAULT_MOCK_RESPONSE.inputTokens)
      expect(r.outputTokens).toBe(DEFAULT_MOCK_RESPONSE.outputTokens)
      expect(r.stopReason).toBe(DEFAULT_MOCK_RESPONSE.stopReason)
      expect(r.withUsage).toBe(DEFAULT_MOCK_RESPONSE.withUsage)
    })

    it("baseUrl 覆盖 default", () => {
      const r = resolveMockResponse("mock://?text=from-baseUrl&inputTokens=99", {})
      expect(r.text).toBe("from-baseUrl")
      expect(r.inputTokens).toBe(99)
      // 未覆盖的字段保持默认
      expect(r.outputTokens).toBe(DEFAULT_MOCK_RESPONSE.outputTokens)
    })

    it("env 覆盖 baseUrl", () => {
      const r = resolveMockResponse(
        "mock://?text=from-baseUrl",
        { CODEPILOT_MOCK_TEXT: "from-env" },
      )
      expect(r.text).toBe("from-env")
    })

    it("env 覆盖 withUsage 显式 false", () => {
      const r = resolveMockResponse(
        "mock://?withUsage=true",
        { CODEPILOT_MOCK_WITH_USAGE: "false" },
      )
      expect(r.withUsage).toBe(false)
    })

    it("baseUrl 显式 false 覆盖默认 true", () => {
      const r = resolveMockResponse("mock://?withUsage=false", {})
      expect(r.withUsage).toBe(false)
    })

    it("非 mock: 协议 baseUrl 不影响默认值", () => {
      const r = resolveMockResponse("http://localhost:11434", {})
      expect(r).toEqual(DEFAULT_MOCK_RESPONSE)
    })

    it("env 完整覆盖所有字段", () => {
      const r = resolveMockResponse(undefined, {
        CODEPILOT_MOCK_TEXT: "env text",
        CODEPILOT_MOCK_INPUT_TOKENS: "100",
        CODEPILOT_MOCK_OUTPUT_TOKENS: "200",
        CODEPILOT_MOCK_STOP_REASON: "length",
        CODEPILOT_MOCK_WITH_USAGE: "false",
      })
      expect(r).toEqual({
        text: "env text",
        inputTokens: 100,
        outputTokens: 200,
        stopReason: "length",
        withUsage: false,
        toolCalls: undefined,
      })
    })
  })

  describe("mockFactory 真实接入", () => {
    it("不再忽略 _config，从 baseUrl 读取响应", async () => {
      const config = makeMockConfig("mock://?text=from-factory&inputTokens=42")
      const svc = await mockFactory(config).pipe(Effect.runPromise)
      expect(svc.id).toBe("mock")

      const events = await svc.generate({
        ...testRequest,
        model: { provider: "mock", model: "mock-model" },
      }).pipe(Effect.runPromise)

      const textEvent = events.find((e) => e._tag === "TextDelta")
      expect(textEvent).toBeDefined()
      expect((textEvent as { text?: string }).text).toBe("from-factory")

      const usageEvent = events.find((e) => e._tag === "Usage")
      expect(usageEvent).toBeDefined()
      expect((usageEvent as { inputTokens?: number }).inputTokens).toBe(42)
    })

    it("默认 baseUrl 仍使用 DEFAULT_MOCK_RESPONSE", async () => {
      const config = makeMockConfig("http://localhost:11434") // 非 mock: 协议
      const svc = await mockFactory(config).pipe(Effect.runPromise)
      const events = await svc.generate(testRequest).pipe(Effect.runPromise)
      const textEvent = events.find((e) => e._tag === "TextDelta")
      expect((textEvent as { text?: string }).text).toBe(DEFAULT_MOCK_RESPONSE.text)
    })

    it("env 覆盖 baseUrl（生产装配场景）", async () => {
      const prevText = process.env.CODEPILOT_MOCK_TEXT
      process.env.CODEPILOT_MOCK_TEXT = "from-process-env"
      try {
        const config = makeMockConfig("mock://?text=from-baseUrl")
        const svc = await mockFactory(config).pipe(Effect.runPromise)
        const events = await svc.generate(testRequest).pipe(Effect.runPromise)
        const textEvent = events.find((e) => e._tag === "TextDelta")
        expect((textEvent as { text?: string }).text).toBe("from-process-env")
      } finally {
        if (prevText === undefined) delete process.env.CODEPILOT_MOCK_TEXT
        else process.env.CODEPILOT_MOCK_TEXT = prevText
      }
    })

    it("支持通过 baseUrl 配置工具调用响应", async () => {
      const tc = encodeURIComponent(
        JSON.stringify([{ id: "tc-1", name: "read", arguments: { path: "/x" } }]),
      )
      const config = makeMockConfig(`mock://?withUsage=false&toolCalls=${tc}&stopReason=tool_calls`)
      const svc = await mockFactory(config).pipe(Effect.runPromise)
      const events = await svc.generate(testRequest).pipe(Effect.runPromise)

      // 应有 ToolCall 事件
      const toolCallEvent = events.find((e) => e._tag === "ToolCall")
      expect(toolCallEvent).toBeDefined()
      expect((toolCallEvent as { name?: string }).name).toBe("read")

      // 不应有 Usage 事件
      const usageEvent = events.find((e) => e._tag === "Usage")
      expect(usageEvent).toBeUndefined()

      // stopReason 应为 tool_calls
      const doneEvent = events.find((e) => e._tag === "Done")
      expect((doneEvent as { stopReason?: string }).stopReason).toBe("tool_calls")
    })

    it("返回的 service 满足 LLMProviderService 接口", async () => {
      const config = makeMockConfig("mock://?text=test")
      const svc = await mockFactory(config).pipe(Effect.runPromise)
      expect(typeof svc.id).toBe("string")
      expect(typeof svc.apiVersion).toBe("string")
      expect(typeof svc.toolResultRole).toBe("string")
      expect(typeof svc.stream).toBe("function")
      expect(typeof svc.generate).toBe("function")
      expect(typeof svc.nativeTools).toBe("function")
      expect(typeof svc.formatToolResult).toBe("function")
      expect(typeof svc.formatAssistantMessage).toBe("function")
    })

    it("stream 与 generate 返回一致的事件", async () => {
      const config = makeMockConfig("mock://?text=stream-test&inputTokens=10&outputTokens=20")
      const svc = await mockFactory(config).pipe(Effect.runPromise)

      const streamEvents = Array.from(
        await Stream.runCollect(svc.stream(testRequest)).pipe(Effect.runPromise),
      )
      const genEvents = await svc.generate(testRequest).pipe(Effect.runPromise)

      expect(streamEvents).toEqual(genEvents)
    })
  })
})
