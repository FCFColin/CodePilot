// @codepilot/core — Mock Provider
// 测试用，返回固定响应（无 HTTP 调用）
// 供单测与集成测试使用
//
// T4.3 (#89) 修复: mockFactory 真实接入 — 真正消费 ProviderConfig 与环境变量，
// 从 baseUrl 查询参数或 CODEPILOT_MOCK_* 环境变量推导 MockResponse，
// 使 mock Provider 从"忽略 _config 的硬编码占位"升级为"配置驱动的真实接入"。
// 保留 makeMockProvider(response) 作为测试 API（显式注入响应）。

import { Effect, Stream } from "effect"
import {
  collectStream,
  type LLMError,
  type LLMEvent,
  type LLMProviderService,
  type LLMRequest,
  makeProviderDescription,
  OPENAI_TOOL_RESULT_ROLE,
  type ToolCall,
} from "@codepilot/llm"
import type { ProviderConfig } from "../types"

// ============================================================================
// Mock 响应配置
// ============================================================================

export interface MockResponse {
  /** 文本内容（分多个 TextDelta 发出） */
  readonly text?: string
  /** 是否发出 Usage 事件 */
  readonly withUsage?: boolean
  /** 输入 token 数（默认 10） */
  readonly inputTokens?: number
  /** 输出 token 数（默认 20） */
  readonly outputTokens?: number
  /** 停止原因（默认 "stop"） */
  readonly stopReason?: string
  /** 模拟工具调用 */
  readonly toolCalls?: ReadonlyArray<{
    readonly id: string
    readonly name: string
    readonly arguments: Record<string, unknown>
  }>
}

/** 默认 Mock 响应 */
export const DEFAULT_MOCK_RESPONSE: MockResponse = {
  text: "Hello from mock provider",
  withUsage: true,
  inputTokens: 10,
  outputTokens: 20,
  stopReason: "stop",
}

// ============================================================================
// makeMockProvider — 创建 Mock Provider Service
// ============================================================================

/**
 * 创建 Mock Provider 的 LLMProviderService。
 *
 * - 无 HTTP 调用
 * - 返回固定 LLMEvent 流（TextDelta → Usage → Done）
 * - 支持自定义响应（makeMockProviderWithResponse）
 * - 供单测与集成测试使用
 */
export function makeMockProvider(
  response: MockResponse = DEFAULT_MOCK_RESPONSE,
): LLMProviderService {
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

  return makeProviderDescription({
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
}

/** 创建带自定义响应的 Mock Provider（供测试使用）。 */
export function makeMockProviderWithResponse(
  response: MockResponse,
): LLMProviderService {
  return makeMockProvider(response)
}

// ============================================================================
// 配置驱动的 MockResponse 推导（T4.3 #89 真实接入核心）
// ============================================================================

/**
 * 解析 mock baseUrl 查询参数为 MockResponse 部分字段。
 *
 * 支持的 baseUrl 格式:
 * - `mock://default` — 使用 DEFAULT_MOCK_RESPONSE
 * - `mock://?text=Hello&inputTokens=100&outputTokens=200&stopReason=stop&withUsage=false`
 * - `mock://?toolCalls=[{"id":"tc-1","name":"read","arguments":{}}]` (URL-encoded JSON)
 * - 任意非 mock: 协议 → 走默认响应（兼容旧配置）
 *
 * 仅消费识别到的字段；未识别的字段保持 MockResponse 默认值。
 */
export function parseMockBaseUrl(baseUrl: string): Partial<MockResponse> {
  const out: Partial<MockResponse> = {}
  if (!baseUrl || typeof baseUrl !== "string") return out

  // 仅识别 mock: / mock:// 协议；其他协议（http:// 等）保持默认
  if (!baseUrl.startsWith("mock:")) return out

  // 提取 query string（兼容 mock://?x=1 / mock:?x=1 / mock://default?x=1）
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

/**
 * 从环境变量读取 MockResponse 覆盖字段。
 *
 * 支持的环境变量:
 * - CODEPILOT_MOCK_TEXT — 文本内容
 * - CODEPILOT_MOCK_INPUT_TOKENS — 输入 token 数（需为非负整数）
 * - CODEPILOT_MOCK_OUTPUT_TOKENS — 输出 token 数（需为非负整数）
 * - CODEPILOT_MOCK_STOP_REASON — 停止原因
 * - CODEPILOT_MOCK_WITH_USAGE — "true"/"1" 启用，"false"/"0" 禁用
 * - CODEPILOT_MOCK_TOOL_CALLS — JSON 数组字符串
 */
export function readMockEnv(env: NodeJS.ProcessEnv = process.env): Partial<MockResponse> {
  const out: Partial<MockResponse> = {}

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

/**
 * 合并 MockResponse 三层来源（优先级 env > baseUrl > 默认）。
 *
 * @param baseUrl ProviderConfig.baseUrl
 * @param env 环境变量字典（默认 process.env）
 * @returns 合并后的 MockResponse
 */
export function resolveMockResponse(
  baseUrl?: string,
  env: NodeJS.ProcessEnv = process.env,
): MockResponse {
  const fromDefault = DEFAULT_MOCK_RESPONSE
  const fromBaseUrl = baseUrl ? parseMockBaseUrl(baseUrl) : {}
  const fromEnv = readMockEnv(env)

  // 显式覆盖链: env > baseUrl > default
  // 注意 withUsage 默认为 true，需要区分"未设置"与"显式 false"
  const withUsage =
    fromEnv.withUsage !== undefined
      ? fromEnv.withUsage
      : fromBaseUrl.withUsage !== undefined
        ? fromBaseUrl.withUsage
        : fromDefault.withUsage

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
// 工厂函数（供 registry 调用）— T4.3 #89 真实接入
// ============================================================================

/**
 * mockFactory — 真实接入版（T4.3 #89）。
 *
 * 不再忽略 `_config`，而是从 ProviderConfig.baseUrl 与 CODEPILOT_MOCK_*
 * 环境变量推导 MockResponse，使 mock Provider 可在 LLMProviderRegistryLive
 * 中通过 Config 真实装配并按配置返回差异化响应。
 *
 * 配置优先级: env > baseUrl > DEFAULT_MOCK_RESPONSE
 *
 * 示例 Config:
 * ```ts
 * {
 *   type: "mock",
 *   baseUrl: "mock://?text=Hi&inputTokens=50&outputTokens=100",
 *   model: "mock-gpt",
 *   // ... 其他字段忽略
 * }
 * ```
 *
 * 环境变量覆盖:
 * ```
 * CODEPILOT_MOCK_TEXT="Hello from env"
 * CODEPILOT_MOCK_INPUT_TOKENS=200
 * ```
 */
export function mockFactory(
  config: ProviderConfig,
): Effect.Effect<LLMProviderService, never, never> {
  const response = resolveMockResponse(config.baseUrl, process.env)
  return Effect.succeed(makeMockProvider(response))
}
