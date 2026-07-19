// packages/llm/src/__tests__/v2-route-gaps.test.ts
// Task P2-1c：测试 V2 Route 缺口补齐
// - auth.ts: customHeaderAuth (Azure) + apiKeyAuth (Google AI)
// - Route.streamFormat: "sse" | "ndjson"
// - makeMockClient: 无 HTTP 调用的 Mock LLMClient
// - configToRoute: Azure / Google AI / Ollama / Anthropic / mock 路由配置
// - isV2Supported: 所有剩余 provider 均走 V2 路径

import { describe, expect, it } from "bun:test"
import { Effect, Stream } from "effect"
import {
  bearerAuth,
  xApiKeyAuth,
  apiKeyAuth,
  customHeaderAuth,
  noAuth,
  makeEndpoint,
  makeRoute,
  openaiFraming,
  anthropicFraming,
  geminiFraming,
  type Route,
} from "../route"
import {
  configToRoute,
  isV2Supported,
  makeV2ProviderLayer,
} from "../v2-adapter"
import {
  makeMockClient,
  makeMockClientFromConfig,
  DEFAULT_MOCK_RESPONSE,
  resolveMockResponse,
  type MockResponse,
} from "../client/mock"
import type { ProviderConfig, ProviderType } from "../types"
import { LLMProvider } from "../provider"

// ============================================================================
// 辅助：构造 ProviderConfig
// ============================================================================

function makeConfig(
  type: ProviderType,
  overrides: Partial<ProviderConfig> = {},
): ProviderConfig {
  return {
    type,
    apiKey: "test-key",
    ...overrides,
  }
}

// ============================================================================
// 1. Auth 工厂测试
// ============================================================================

describe("Task P2-1c: Auth 工厂", () => {
  describe("customHeaderAuth", () => {
    it("合并额外 headers 到现有 headers", async () => {
      const auth = customHeaderAuth({ "api-key": "my-azure-key" })
      const headers = { "Content-Type": "application/json" }
      const result = await Effect.runPromise(auth.apply(headers))
      expect(result).toEqual({
        "Content-Type": "application/json",
        "api-key": "my-azure-key",
      })
    })

    it("type 为 custom", () => {
      const auth = customHeaderAuth({ "api-key": "k" })
      expect(auth.type).toBe("custom")
    })

    it("多个 headers 合并", async () => {
      const auth = customHeaderAuth({
        "api-key": "key",
        "x-custom": "val",
      })
      const result = await Effect.runPromise(auth.apply({}))
      expect(result).toEqual({
        "api-key": "key",
        "x-custom": "val",
      })
    })
  })

  describe("apiKeyAuth", () => {
    it("默认 header 名为 x-goog-api-key", async () => {
      const auth = apiKeyAuth("my-google-key")
      const result = await Effect.runPromise(auth.apply({}))
      expect(result).toEqual({ "x-goog-api-key": "my-google-key" })
    })

    it("自定义 header 名", async () => {
      const auth = apiKeyAuth("k", "x-custom-key")
      const result = await Effect.runPromise(auth.apply({}))
      expect(result).toEqual({ "x-custom-key": "k" })
    })

    it("type 为 custom", () => {
      const auth = apiKeyAuth("k")
      expect(auth.type).toBe("custom")
    })
  })

  describe("noAuth", () => {
    it("透传 headers", async () => {
      const auth = noAuth()
      const result = await Effect.runPromise(auth.apply({ a: "b" }))
      expect(result).toEqual({ a: "b" })
    })
  })
})

// ============================================================================
// 2. Route.streamFormat 测试
// ============================================================================

describe("Task P2-1c: Route.streamFormat", () => {
  it("makeRoute 默认 streamFormat 为 undefined（视为 sse）", async () => {
    const route = await Effect.runPromise(
      makeRoute({
        protocol: "openai-compatible-chat",
        endpoint: makeEndpoint({ baseUrl: "https://example.com" }),
        auth: bearerAuth("k"),
        framing: openaiFraming,
      }),
    )
    expect(route.streamFormat).toBeUndefined()
  })

  it("makeRoute 支持 streamFormat: ndjson", async () => {
    const route = await Effect.runPromise(
      makeRoute({
        protocol: "openai-compatible-chat",
        endpoint: makeEndpoint({ baseUrl: "http://localhost:11434" }),
        auth: noAuth(),
        framing: openaiFraming,
        streamFormat: "ndjson",
      }),
    )
    expect(route.streamFormat).toBe("ndjson")
  })
})

// ============================================================================
// 3. makeMockClient 测试
// ============================================================================

describe("Task P2-1c: makeMockClient", () => {
  it("generate 返回预设 LLMResponse", async () => {
    const client = makeMockClient({
      text: "Hello from mock",
      withUsage: true,
      inputTokens: 5,
      outputTokens: 10,
      stopReason: "stop",
    })
    const resp = await Effect.runPromise(
      client.generate({
        model: "mock-model",
        messages: [{ role: "user", content: "Hi" }],
      }),
    )
    expect(resp.content).toBe("Hello from mock")
    expect(resp.usage.promptTokens).toBe(5)
    expect(resp.usage.completionTokens).toBe(10)
    expect(resp.finishReason).toBe("stop")
  })

  it("stream 返回预设 LLMStreamPart 流", async () => {
    const client = makeMockClient({
      text: "stream text",
      stopReason: "stop",
    })
    const streamEffect = client.stream({
      model: "mock-model",
      messages: [{ role: "user", content: "Hi" }],
    })
    const partStream = await Effect.runPromise(streamEffect)
    const parts = await Effect.runPromise(Stream.runCollect(partStream))
    const arr = Array.from(parts)
    expect(arr.length).toBe(2)
    expect(arr[0]).toEqual({ type: "text-delta", text: "stream text" })
    expect(arr[1].type).toBe("finish")
  })

  it("toolCalls 正确映射", async () => {
    const client = makeMockClient({
      text: "",
      toolCalls: [
        { id: "tc1", name: "read_file", arguments: { path: "/tmp" } },
      ],
      stopReason: "tool_calls",
    })
    const resp = await Effect.runPromise(
      client.generate({ model: "m", messages: [] }),
    )
    expect(resp.toolCalls).toHaveLength(1)
    expect(resp.toolCalls[0].id).toBe("tc1")
    expect(resp.toolCalls[0].name).toBe("read_file")
    expect(resp.finishReason).toBe("tool-calls")
  })

  it("默认响应（DEFAULT_MOCK_RESPONSE）", async () => {
    const client = makeMockClient()
    const resp = await Effect.runPromise(
      client.generate({ model: "m", messages: [] }),
    )
    expect(resp.content).toBe(DEFAULT_MOCK_RESPONSE.text ?? "")
  })

  it("resolveMockResponse 从 baseUrl query params 推导", () => {
    const resp = resolveMockResponse(
      "mock://test?text=custom&inputTokens=100&outputTokens=200&stopReason=length",
    )
    expect(resp.text).toBe("custom")
    expect(resp.inputTokens).toBe(100)
    expect(resp.outputTokens).toBe(200)
    expect(resp.stopReason).toBe("length")
  })

  it("resolveMockResponse 从 env 推导", () => {
    const env = {
      CODEPILOT_MOCK_TEXT: "from-env",
      CODEPILOT_MOCK_INPUT_TOKENS: "42",
    } as NodeJS.ProcessEnv
    const resp = resolveMockResponse(undefined, env)
    expect(resp.text).toBe("from-env")
    expect(resp.inputTokens).toBe(42)
  })

  it("makeMockClientFromConfig 整合 baseUrl + env", async () => {
    const client = makeMockClientFromConfig({
      baseUrl: "mock://test?text=from-url",
    })
    const resp = await Effect.runPromise(
      client.generate({ model: "m", messages: [] }),
    )
    expect(resp.content).toBe("from-url")
  })
})

// ============================================================================
// 4. configToRoute 测试
// ============================================================================

describe("Task P2-1c: configToRoute（全部 provider 路由）", () => {
  it("OpenAI 兼容 preset → openai-compatible-chat + bearerAuth", async () => {
    const route = await Effect.runPromise(configToRoute(makeConfig("openai"))!)
    expect(route.protocol.type).toBe("openai-compatible-chat")
    expect(route.auth.type).toBe("bearer")
    expect(route.endpoint.baseUrl).toBe("https://api.openai.com")
    expect(route.framing).toBe(openaiFraming)
    expect(route.streamFormat).toBeUndefined()
  })

  it("Azure → openai-compatible-chat + customHeaderAuth(api-key)", async () => {
    const route = await Effect.runPromise(configToRoute(makeConfig("azure"))!)
    expect(route.protocol.type).toBe("openai-compatible-chat")
    expect(route.auth.type).toBe("custom")
    // Azure endpoint 应含 deployment-in-URL path
    const url = route.endpoint.resolve(route.protocol.type, "my-deployment")
    expect(url).toContain("/openai/deployments/my-deployment/chat/completions")
    expect(url).toContain("api-version=")
  })

  it("Azure auth 注入 api-key header", async () => {
    const route = await Effect.runPromise(
      configToRoute(makeConfig("azure", { apiKey: "azure-key-123" }))!,
    )
    const headers = await Effect.runPromise(route.auth.apply({}))
    expect(headers).toHaveProperty("api-key", "azure-key-123")
  })

  it("Anthropic → anthropic-messages + xApiKeyAuth", async () => {
    const route = await Effect.runPromise(configToRoute(makeConfig("anthropic"))!)
    expect(route.protocol.type).toBe("anthropic-messages")
    expect(route.auth.type).toBe("x-api-key")
    expect(route.framing).toBe(anthropicFraming)
  })

  it("Google AI → gemini + apiKeyAuth(x-goog-api-key)", async () => {
    const route = await Effect.runPromise(configToRoute(makeConfig("google-ai"))!)
    expect(route.protocol.type).toBe("gemini")
    expect(route.auth.type).toBe("custom")
    // 验证 auth 注入 x-goog-api-key
    const headers = await Effect.runPromise(route.auth.apply({}))
    expect(headers).toHaveProperty("x-goog-api-key")
    expect(route.framing).toBe(geminiFraming)
  })

  it("Google (alias) → gemini + apiKeyAuth", async () => {
    const route = await Effect.runPromise(configToRoute(makeConfig("google"))!)
    expect(route.protocol.type).toBe("gemini")
    expect(route.framing).toBe(geminiFraming)
  })

  it("Ollama → openai-compatible-chat + noAuth + ndjson", async () => {
    const route = await Effect.runPromise(configToRoute(makeConfig("ollama"))!)
    expect(route.protocol.type).toBe("openai-compatible-chat")
    expect(route.auth.type).toBe("custom")
    expect(route.streamFormat).toBe("ndjson")
    // Ollama endpoint path 为 /api/chat
    const url = route.endpoint.resolve(route.protocol.type, "llama3")
    expect(url).toContain("/api/chat")
  })

  it("openai-compat → openai-compatible-chat + bearerAuth + 用户 baseUrl", async () => {
    const route = await Effect.runPromise(
      configToRoute(
        makeConfig("openai-compat", { baseUrl: "https://custom.api.com" }),
      )!,
    )
    expect(route.protocol.type).toBe("openai-compatible-chat")
    expect(route.auth.type).toBe("bearer")
    expect(route.endpoint.baseUrl).toBe("https://custom.api.com")
  })

  it("mock → 返回 null（不走 Route）", () => {
    const result = configToRoute(makeConfig("mock"))
    expect(result).toBeNull()
  })

  it("所有 OpenAI 兼容 preset 路由正确", async () => {
    const types: ProviderType[] = [
      "openai",
      "groq",
      "deepseek",
      "mistral",
      "together",
      "lmstudio",
      "grok",
      "openrouter",
    ]
    for (const type of types) {
      const route = await Effect.runPromise(configToRoute(makeConfig(type))!)
      expect(route.protocol.type).toBe("openai-compatible-chat")
      expect(route.auth.type).toBe("bearer")
    }
  })
})

// ============================================================================
// 5. isV2Supported 测试
// ============================================================================

describe("Task P2-1c: isV2Supported", () => {
  it("所有剩余 provider 均支持 V2", () => {
    const supported: ProviderType[] = [
      "openai",
      "groq",
      "deepseek",
      "mistral",
      "together",
      "lmstudio",
      "grok",
      "openrouter",
      "azure",
      "anthropic",
      "google-ai",
      "google",
      "ollama",
      "openai-compat",
      "mock",
    ]
    for (const type of supported) {
      expect(isV2Supported(type)).toBe(true)
    }
  })
})

// ============================================================================
// 6. makeV2ProviderLayer 集成测试
// ============================================================================

describe("Task P2-1c: makeV2ProviderLayer 集成", () => {
  it("mock provider 构造 Layer 成功", async () => {
    const layer = makeV2ProviderLayer(makeConfig("mock"))
    const service = await Effect.runPromise(
      Effect.provide(LLMProvider, layer).pipe(
        Effect.flatMap((s) => Effect.succeed(s)),
      ),
    )
    expect(service).toBeDefined()
    expect(service.id).toBe("mock")
  })

  it("openai provider 构造 Layer 成功", async () => {
    const layer = makeV2ProviderLayer(makeConfig("openai"))
    const service = await Effect.runPromise(
      Effect.provide(LLMProvider, layer).pipe(
        Effect.flatMap((s) => Effect.succeed(s)),
      ),
    )
    expect(service).toBeDefined()
    expect(service.id).toBe("openai")
  })

  it("anthropic provider 构造 Layer 成功", async () => {
    const layer = makeV2ProviderLayer(makeConfig("anthropic"))
    const service = await Effect.runPromise(
      Effect.provide(LLMProvider, layer).pipe(
        Effect.flatMap((s) => Effect.succeed(s)),
      ),
    )
    expect(service).toBeDefined()
    expect(service.id).toBe("anthropic")
  })

  it("google-ai provider 构造 Layer 成功", async () => {
    const layer = makeV2ProviderLayer(makeConfig("google-ai"))
    const service = await Effect.runPromise(
      Effect.provide(LLMProvider, layer).pipe(
        Effect.flatMap((s) => Effect.succeed(s)),
      ),
    )
    expect(service).toBeDefined()
    expect(service.id).toBe("google-ai")
  })

  it("ollama provider 构造 Layer 成功", async () => {
    const layer = makeV2ProviderLayer(makeConfig("ollama"))
    const service = await Effect.runPromise(
      Effect.provide(LLMProvider, layer).pipe(
        Effect.flatMap((s) => Effect.succeed(s)),
      ),
    )
    expect(service).toBeDefined()
    expect(service.id).toBe("ollama")
  })

  it("azure provider 构造 Layer 成功", async () => {
    const layer = makeV2ProviderLayer(makeConfig("azure"))
    const service = await Effect.runPromise(
      Effect.provide(LLMProvider, layer).pipe(
        Effect.flatMap((s) => Effect.succeed(s)),
      ),
    )
    expect(service).toBeDefined()
    expect(service.id).toBe("azure")
  })
})
