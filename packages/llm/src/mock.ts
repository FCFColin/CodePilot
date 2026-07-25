// @codepilot/llm — Mock Provider (test only)
// 无 HTTP 调用，返回固定 LLMEvent 流
// 供单测与集成测试使用

import { Effect, Layer, Stream } from "effect"
import {
  collectStream,
  LLMProvider,
  makeProviderDescription,
  OPENAI_TOOL_RESULT_ROLE,
  type LLMProviderService,
} from "./provider"
import {
  type LLMError,
  type LLMEvent,
  type LLMRequest,
  type ToolCall,
} from "./types"

// ============================================================================
// Mock 响应配置
// ============================================================================

export interface MockResponse {
  readonly text?: string
  readonly withUsage?: boolean
  readonly inputTokens?: number
  readonly outputTokens?: number
  readonly stopReason?: string
  readonly toolCalls?: ReadonlyArray<{
    readonly id: string
    readonly name: string
    readonly arguments: Record<string, unknown>
  }>
}

export const DEFAULT_MOCK_RESPONSE: MockResponse = {
  text: "Hello from mock provider",
  withUsage: true,
  inputTokens: 10,
  outputTokens: 20,
  stopReason: "stop",
}

// ============================================================================
// 配置驱动的 MockResponse 推导
// ============================================================================

export function parseMockBaseUrl(baseUrl: string): Partial<MockResponse> {
  const out: { -readonly [K in keyof MockResponse]?: MockResponse[K] } = {}
  if (!baseUrl || typeof baseUrl !== "string") return out
  if (!baseUrl.startsWith("mock:")) return out

  const qIdx = baseUrl.indexOf("?")
  if (qIdx === -1) return out
  const query = baseUrl.slice(qIdx + 1)
  if (!query) return out

  const params = new URLSearchParams(query)

  const text = params.get("text")
  if (text !== null) out.text = text

  const withUsageRaw = params.get("withUsage")
  if (withUsageRaw !== null) out.withUsage = withUsageRaw === "true" || withUsageRaw === "1"

  const inputTokensRaw = params.get("inputTokens")
  if (inputTokensRaw !== null) {
    const n = Number(inputTokensRaw)
    if (Number.isFinite(n) && n >= 0) out.inputTokens = n
  }

  const outputTokensRaw = params.get("outputTokens")
  if (outputTokensRaw !== null) {
    const n = Number(outputTokensRaw)
    if (Number.isFinite(n) && n >= 0) out.outputTokens = n
  }

  const stopReason = params.get("stopReason")
  if (stopReason !== null) out.stopReason = stopReason

  const toolCallsRaw = params.get("toolCalls")
  if (toolCallsRaw !== null) {
    try {
      const parsed = JSON.parse(toolCallsRaw)
      if (Array.isArray(parsed)) {
        out.toolCalls = parsed.filter(
          (it): it is { id: string; name: string; arguments: Record<string, unknown> } =>
            it !== null &&
            typeof it === "object" &&
            typeof (it as { id?: unknown }).id === "string" &&
            typeof (it as { name?: unknown }).name === "string" &&
            (it as { arguments?: unknown }).arguments !== undefined &&
            typeof (it as { arguments?: unknown }).arguments === "object",
        )
      }
    } catch {
      // 忽略解析失败
    }
  }

  return out
}

export function readMockEnv(env: NodeJS.ProcessEnv = process.env): Partial<MockResponse> {
  const out: { -readonly [K in keyof MockResponse]?: MockResponse[K] } = {}

  const text = env.CODEPILOT_MOCK_TEXT
  if (text !== undefined && text !== "") out.text = text

  const withUsageRaw = env.CODEPILOT_MOCK_WITH_USAGE
  if (withUsageRaw !== undefined && withUsageRaw !== "") {
    out.withUsage = withUsageRaw === "true" || withUsageRaw === "1"
  }

  const inputTokensRaw = env.CODEPILOT_MOCK_INPUT_TOKENS
  if (inputTokensRaw !== undefined && inputTokensRaw !== "") {
    const n = Number(inputTokensRaw)
    if (Number.isFinite(n) && n >= 0) out.inputTokens = n
  }

  const outputTokensRaw = env.CODEPILOT_MOCK_OUTPUT_TOKENS
  if (outputTokensRaw !== undefined && outputTokensRaw !== "") {
    const n = Number(outputTokensRaw)
    if (Number.isFinite(n) && n >= 0) out.outputTokens = n
  }

  const stopReason = env.CODEPILOT_MOCK_STOP_REASON
  if (stopReason !== undefined && stopReason !== "") out.stopReason = stopReason

  const toolCallsRaw = env.CODEPILOT_MOCK_TOOL_CALLS
  if (toolCallsRaw !== undefined && toolCallsRaw !== "") {
    try {
      const parsed = JSON.parse(toolCallsRaw)
      if (Array.isArray(parsed)) {
        out.toolCalls = parsed.filter(
          (it): it is { id: string; name: string; arguments: Record<string, unknown> } =>
            it !== null &&
            typeof it === "object" &&
            typeof (it as { id?: unknown }).id === "string" &&
            typeof (it as { name?: unknown }).name === "string" &&
            (it as { arguments?: unknown }).arguments !== undefined &&
            typeof (it as { arguments?: unknown }).arguments === "object",
        )
      }
    } catch {
      // 忽略解析失败
    }
  }

  return out
}

export function resolveMockResponse(
  baseUrl?: string,
  env: NodeJS.ProcessEnv = process.env,
): MockResponse {
  const fromDefault = DEFAULT_MOCK_RESPONSE
  const fromBaseUrl = baseUrl ? parseMockBaseUrl(baseUrl) : {}
  const fromEnv = readMockEnv(env)

  const withUsage = fromEnv.withUsage ?? fromBaseUrl.withUsage ?? fromDefault.withUsage

  return {
    text: fromEnv.text ?? fromBaseUrl.text ?? fromDefault.text,
    withUsage,
    inputTokens: fromEnv.inputTokens ?? fromBaseUrl.inputTokens ?? fromDefault.inputTokens,
    outputTokens: fromEnv.outputTokens ?? fromBaseUrl.outputTokens ?? fromDefault.outputTokens,
    stopReason: fromEnv.stopReason ?? fromBaseUrl.stopReason ?? fromDefault.stopReason,
    toolCalls: fromEnv.toolCalls ?? fromBaseUrl.toolCalls ?? fromDefault.toolCalls,
  }
}

// ============================================================================
// makeMockLive — 创建 Mock Provider Layer
// ============================================================================

export function makeMockLive(
  response: MockResponse = DEFAULT_MOCK_RESPONSE,
): Layer.Layer<LLMProvider> {
  const buildEvents = (): LLMEvent[] => {
    const events: LLMEvent[] = []
    if (response.text) {
      events.push({ _tag: "TextDelta", text: response.text })
    }
    if (response.toolCalls) {
      for (const tc of response.toolCalls) {
        events.push({
          _tag: "ToolCall",
          id: tc.id,
          name: tc.name,
          arguments: tc.arguments,
        })
      }
    }
    if (response.withUsage) {
      events.push({
        _tag: "Usage",
        inputTokens: response.inputTokens ?? 10,
        outputTokens: response.outputTokens ?? 20,
      })
    }
    events.push({ _tag: "Done", stopReason: response.stopReason ?? "stop" })
    return events
  }

  const streamFn = (_request: LLMRequest): Stream.Stream<LLMEvent, LLMError> =>
    Stream.fromIterable(buildEvents())

  const generateFn = collectStream(streamFn)

  const service: LLMProviderService = makeProviderDescription({
    id: "mock",
    apiVersion: "v1",
    toolResultRole: OPENAI_TOOL_RESULT_ROLE,
    stream: streamFn,
    generate: generateFn,
    nativeTools: (registry?: unknown) => {
      return Array.isArray(registry) ? registry : []
    },
    formatToolResult: (role: string, toolCallId: string, content: string) => ({
      role,
      tool_call_id: toolCallId,
      content,
    }),
    formatAssistantMessage: (text: string, toolCalls: ReadonlyArray<ToolCall>) => {
      if (toolCalls.length === 0) {
        return { role: "assistant", content: text || "" }
      }
      return {
        role: "assistant",
        content: text || "",
        tool_calls: toolCalls.map((tc) => ({
          id: tc.id,
          type: "function",
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.arguments),
          },
        })),
      }
    },
  })

  return Layer.effect(LLMProvider, Effect.sync(() => service))
}

// ============================================================================
// 配置驱动的 MockLive（供 createProviderFromConfig 使用）
// ============================================================================

export function makeMockLiveFromConfig(opts: {
  readonly baseUrl?: string
}): Layer.Layer<LLMProvider> {
  const response = resolveMockResponse(opts.baseUrl, process.env)
  return makeMockLive(response)
}
