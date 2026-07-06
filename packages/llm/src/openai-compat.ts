// @codepilot/llm — OpenAI 兼容 Provider 具体实现
// 对应 Python: providers._impl.openai_compat.OpenAICompatProvider
// 支持 OpenAI / DeepSeek / Moonshot / Zhipu 等 OpenAI 兼容 API

import { Effect, Layer, Stream } from "effect"
import {
  collectStream,
  LLMProvider,
  makeProviderDescription,
  OPENAI_TOOL_RESULT_ROLE,
  type LLMProviderService,
} from "./provider"
import { parseOpenAIStream, sseFraming } from "./stream"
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
// OpenAI 兼容配置
// ============================================================================

export interface OpenAICompatConfig {
  readonly apiKey: string
  readonly baseUrl: string
}

// ============================================================================
// 消息格式转换（对应 Python convert_messages_openai）
// ============================================================================

/**
 * 将 LLMRequest.messages 转换为 OpenAI 兼容 API 格式。
 * - system 消息保留在 messages 数组中（与 Anthropic 不同）
 * - content 字符串透传
 */
export function convertMessagesForOpenAI(
  messages: ReadonlyArray<{ role: string; content: string | unknown }>,
): ReadonlyArray<Record<string, unknown>> {
  const result: Record<string, unknown>[] = []
  for (const msg of messages) {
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
// makeOpenAICompatLive — 创建 OpenAI 兼容 Provider Layer
// ============================================================================

/**
 * 创建 OpenAICompatLive Layer。
 *
 * HTTP 调用流程:
 * 1. POST {baseUrl}/v1/chat/completions (stream=true)
 * 2. headers: Authorization: Bearer {apiKey}, content-type: application/json
 * 3. body: { model, messages, tools, stream, max_tokens, temperature }
 *    system 消息在 messages 数组中
 * 4. 响应 body → sseFraming → parseOpenAIStream → LLMEvent Stream
 *
 * 错误映射:
 * - 401 → AuthError
 * - 429 → RateLimitError
 * - 其他 → ProviderError
 */
export function makeOpenAICompatLive(config: OpenAICompatConfig): Layer.Layer<LLMProvider> {
  const url = `${config.baseUrl}/v1/chat/completions`

  const streamFn = (request: LLMRequest): Stream.Stream<LLMEvent, LLMError> =>
    Stream.unwrap(
      Effect.tryPromise({
        try: async () => {
          // OpenAI 格式: system 消息在 messages 数组头部
          const messages: Record<string, unknown>[] = []
          if (request.systemPrompt) {
            messages.push({ role: "system", content: request.systemPrompt })
          }
          messages.push(...convertMessagesForOpenAI(request.messages))

          const body: Record<string, unknown> = {
            model: request.model.model,
            messages,
            stream: true,
            max_tokens: request.maxTokens,
            temperature: request.temperature,
          }
          if (request.tools.length > 0) {
            body.tools = request.tools
          }

          const response = await fetch(url, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${config.apiKey}`,
            },
            body: JSON.stringify(body),
          })

          if (!response.ok) {
            const errorText = await response.text().catch(() => "")
            if (response.status === 401) {
              throw new AuthError({ message: `OpenAI 兼容 API 认证失败: ${errorText}` })
            }
            if (response.status === 429) {
              throw new RateLimitError({
                message: `OpenAI 兼容 API 请求被限流: ${errorText}`,
                retryAfterMs: 5000,
              })
            }
            throw new ProviderError({
              message: `OpenAI 兼容 API 错误 (${response.status}): ${errorText}`,
            })
          }

          if (!response.body) {
            throw new ProviderError({ message: "OpenAI 兼容 API 响应无 body stream" })
          }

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
            (frames) => parseOpenAIStream(frames, { requestTimeoutMs: 120_000 }),
          )
        },
        catch: (e) => {
          if (e instanceof AuthError || e instanceof RateLimitError || e instanceof ProviderError) {
            return e as LLMError
          }
          return new ProviderError({
            message: `OpenAI 兼容 API 请求失败: ${e instanceof Error ? e.message : String(e)}`,
          })
        },
      }),
    )

  const generateFn = collectStream(streamFn)

  const service: LLMProviderService = makeProviderDescription({
    id: "openai-compat",
    apiVersion: "v1",
    toolResultRole: OPENAI_TOOL_RESULT_ROLE,
    stream: streamFn,
    generate: generateFn,
    nativeTools: (registry?: unknown) => {
      const r = registry as { toOpenAIFormat?: () => ReadonlyArray<unknown> } | undefined
      if (r && typeof r.toOpenAIFormat === "function") {
        return r.toOpenAIFormat()
      }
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

  return Layer.succeed(LLMProvider, service)
}

/** 默认 OpenAICompatLive Layer（从环境变量读取配置）。 */
export const OpenAICompatLive: Layer.Layer<LLMProvider> = makeOpenAICompatLive({
  apiKey: process.env["OPENAI_API_KEY"] ?? "",
  baseUrl: process.env["OPENAI_BASE_URL"] ?? "https://api.openai.com",
})
