// @codepilot/llm — Anthropic Provider 具体实现
// 对应 Python: providers._impl.anthropic.AnthropicProvider
// 用 fetch (Bun 原生) + Effect Stream 实现 SSE 流式调用

import { Effect, Layer, Stream } from "effect"
import {
  ANTHROPIC_TOOL_RESULT_ROLE,
  collectStream,
  LLMProvider,
  makeProviderDescription,
  type LLMProviderService,
} from "./provider"
import { parseAnthropicStream, sseFraming } from "./stream"
import {
  AuthError,
  type LLMError,
  type LLMEvent,
  type LLMRequest,
  ProviderError,
  RateLimitError,
  type ToolCall,
} from "./types"

// ============================================================================
// Anthropic 配置
// ============================================================================

export interface AnthropicConfig {
  readonly apiKey: string
  readonly baseUrl?: string
}

// ============================================================================
// 消息格式转换（对应 Python convert_messages_anthropic）
// ============================================================================

/**
 * 将 LLMRequest.messages 转换为 Anthropic API 格式。
 * - system 消息被跳过（system 是 Anthropic 顶层参数，由 LLMRequest.systemPrompt 提供）
 * - 其他消息的 content 透传（已是 provider-native 格式或字符串）
 */
export function convertMessagesForAnthropic(
  messages: ReadonlyArray<{ role: string; content: string | unknown }>,
): ReadonlyArray<Record<string, unknown>> {
  const result: Record<string, unknown>[] = []
  for (const msg of messages) {
    if (msg.role === "system") continue
    const content = msg.content
    if (content !== null && typeof content === "object" && "role" in content) {
      result.push(content as Record<string, unknown>)
    } else {
      result.push({ role: msg.role, content })
    }
  }
  return result
}

// ============================================================================
// makeAnthropicLive — 创建 Anthropic Provider Layer
// ============================================================================

/**
 * 创建 AnthropicLive Layer。
 *
 * HTTP 调用流程:
 * 1. POST {baseUrl}/v1/messages (stream=true)
 * 2. headers: x-api-key, anthropic-version: 2023-06-01, content-type: application/json
 * 3. body: { model, max_tokens, temperature, system, messages, stream, tools }
 * 4. 响应 body → sseFraming → parseAnthropicStream → LLMEvent Stream
 *
 * 错误映射:
 * - 401 → AuthError
 * - 429 → RateLimitError
 * - 其他 → ProviderError
 */
export function makeAnthropicLive(config: AnthropicConfig): Layer.Layer<LLMProvider> {
  const baseUrl = config.baseUrl ?? "https://api.anthropic.com"
  const url = `${baseUrl}/v1/messages`

  const streamFn = (request: LLMRequest): Stream.Stream<LLMEvent, LLMError> =>
    Stream.unwrap(
      Effect.tryPromise({
        try: async () => {
          const body: Record<string, unknown> = {
            model: request.model.model,
            max_tokens: request.maxTokens,
            temperature: request.temperature,
            messages: convertMessagesForAnthropic(request.messages),
            stream: true,
          }
          if (request.systemPrompt) {
            body.system = request.systemPrompt
          }
          if (request.tools.length > 0) {
            body.tools = request.tools
          }

          const response = await fetch(url, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-api-key": config.apiKey,
              "anthropic-version": "2023-06-01",
            },
            body: JSON.stringify(body),
          })

          if (!response.ok) {
            const errorText = await response.text().catch(() => "")
            if (response.status === 401) {
              throw new AuthError({ message: `Anthropic 认证失败: ${errorText}` })
            }
            if (response.status === 429) {
              throw new RateLimitError({
                message: `Anthropic 请求被限流: ${errorText}`,
                retryAfterMs: 5000,
              })
            }
            throw new ProviderError({
              message: `Anthropic API 错误 (${response.status}): ${errorText}`,
            })
          }

          if (!response.body) {
            throw new ProviderError({ message: "Anthropic 响应无 body stream" })
          }

          // 将 ReadableStream<Uint8Array> 转换为 Effect Stream
          const reader = response.body.getReader()
          const chunkStream = Stream.async<Uint8Array>((emit) => {
            (async () => {
              try {
                while (true) {
                  const { done, value } = await reader.read()
                  if (done) break
                  emit.single(value!)
                }
                emit.end()
              } catch (e) {
                emit.fail(e instanceof Error ? e : new Error(String(e)))
              }
            })()
          })

          return chunkStream.pipe(
            sseFraming,
            (frames) => parseAnthropicStream(frames, { requestTimeoutMs: 120_000 }),
          )
        },
        catch: (e) => {
          if (e instanceof AuthError || e instanceof RateLimitError || e instanceof ProviderError) {
            return e as LLMError
          }
          return new ProviderError({
            message: `Anthropic 请求失败: ${e instanceof Error ? e.message : String(e)}`,
          })
        },
      }),
    )

  const generateFn = collectStream(streamFn)

  const service: LLMProviderService = makeProviderDescription({
    id: "anthropic",
    apiVersion: "v1",
    toolResultRole: ANTHROPIC_TOOL_RESULT_ROLE,
    stream: streamFn,
    generate: generateFn,
    nativeTools: (registry?: unknown) => {
      const r = registry as { toAnthropicFormat?: () => ReadonlyArray<unknown> } | undefined
      if (r && typeof r.toAnthropicFormat === "function") {
        return r.toAnthropicFormat()
      }
      return Array.isArray(registry) ? registry : []
    },
    formatToolResult: (role: string, toolCallId: string, content: string) => {
      const block: Record<string, unknown> = {
        type: "tool_result",
        tool_use_id: toolCallId,
        content,
      }
      if (content.startsWith("Error")) {
        block.is_error = true
      }
      return { role, content: [block] }
    },
    formatAssistantMessage: (text: string, toolCalls: ReadonlyArray<ToolCall>) => {
      const content: Record<string, unknown>[] = []
      if (text) {
        content.push({ type: "text", text })
      }
      for (const tc of toolCalls) {
        content.push({
          type: "tool_use",
          id: tc.id,
          name: tc.name,
          input: tc.arguments,
        })
      }
      return { role: "assistant", content }
    },
  })

  return Layer.succeed(LLMProvider, service)
}

/** 默认 AnthropicLive Layer（从环境变量读取配置）。 */
export const AnthropicLive: Layer.Layer<LLMProvider> = makeAnthropicLive({
  apiKey: process.env["ANTHROPIC_API_KEY"] ?? "",
  baseUrl: process.env["ANTHROPIC_BASE_URL"],
})
