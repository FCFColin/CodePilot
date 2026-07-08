// @codepilot/core — OpenAI 兼容 Provider 基类
// 共享 HTTP 调用 + SSE 解析 + 错误映射逻辑
// 子类仅需提供 id / baseUrl / apiKey / 可选 URL 与 header 定制

import { Effect, Stream } from "effect"
import {
  ANTHROPIC_TOOL_RESULT_ROLE,
  AuthError,
  collectStream,
  type LLMError,
  type LLMEvent,
  type LLMProviderService,
  type LLMRequest,
  makeProviderDescription,
  OPENAI_TOOL_RESULT_ROLE,
  parseAnthropicStream,
  parseOpenAIStream,
  ProviderError,
  RateLimitError,
  sseFraming,
  type ToolCall,
} from "@codepilot/llm"

// ============================================================================
// 共享工具函数
// ============================================================================

export function streamReaderToChunks(reader: ReadableStreamDefaultReader<Uint8Array>): Stream.Stream<Uint8Array> {
  return Stream.async<Uint8Array>((emit) => {
    void (async () => {
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          emit.single(value!)
        }
        emit.end()
      } catch (e) {
        emit.fail((e instanceof Error ? e : new Error(String(e))) as never)
      }
    })()
  })
}

// ============================================================================
// OpenAI 兼容配置
// ============================================================================

export interface OpenAICompatProviderOptions {
  /** provider 标识（如 "openai" / "groq" / "deepseek"） */
  readonly id: string
  /** API key（从 config 或环境变量读取） */
  readonly apiKey: string
  /** base URL（如 "https://api.openai.com"） */
  readonly baseUrl: string
  /** 自定义 endpoint 构造（默认 `${baseUrl}/v1/chat/completions`） */
  readonly buildEndpoint?: (baseUrl: string, request: LLMRequest) => string
  /** 自定义请求头（默认 `{ authorization: Bearer {apiKey} }`） */
  readonly buildHeaders?: (apiKey: string) => Record<string, string>
}

// ============================================================================
// 默认 endpoint / headers 构造
// ============================================================================

function defaultEndpoint(baseUrl: string): string {
  return `${baseUrl}/v1/chat/completions`
}

function defaultHeaders(apiKey: string): Record<string, string> {
  return { authorization: `Bearer ${apiKey}` }
}

// ============================================================================
// 消息格式转换（对应 Python convert_messages_openai）
// ============================================================================

/**
 * 将 LLMRequest.messages 转换为 OpenAI 兼容 API 格式。
 * - system 消息保留在 messages 数组中（与 Anthropic 不同）
 * - content 字符串透传，provider-native 格式（含 role 键）直接透传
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
// makeOpenAICompatProvider — 创建 OpenAI 兼容 Provider Service
// ============================================================================

/**
 * 创建 OpenAI 兼容 Provider 的 LLMProviderService。
 *
 * HTTP 调用流程:
 * 1. POST {endpoint} (stream=true)
 * 2. headers: content-type + auth headers
 * 3. body: { model, messages, tools, stream, max_tokens, temperature }
 * 4. 响应 body → sseFraming → parseOpenAIStream → LLMEvent Stream
 *
 * 错误映射:
 * - 401 → AuthError
 * - 429 → RateLimitError
 * - 其他 → ProviderError
 */
export function makeOpenAICompatProvider(
  options: OpenAICompatProviderOptions,
): LLMProviderService {
  const streamFn = (request: LLMRequest): Stream.Stream<LLMEvent, LLMError> =>
    Stream.unwrap(
      Effect.tryPromise({
        try: async () => {
          if (!options.apiKey) {
            throw new AuthError({ message: `${options.id} API key is not configured` })
          }
          const endpoint = options.buildEndpoint
            ? options.buildEndpoint(options.baseUrl, request)
            : defaultEndpoint(options.baseUrl)
          const headersFn = options.buildHeaders ?? defaultHeaders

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

          // Task 5.2 (P2-D9.5.2): LLM endpoint 为配置驱动可信 URL，非 user-input URL，
          // 无需 SSRF 校验（OpenAI/Groq/DeepSeek 等 API 端点均为 trusted config）。
          const response = await fetch(endpoint, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              ...headersFn(options.apiKey),
            },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(60_000),
          })

          if (!response.ok) {
            const errorText = await response.text().catch(() => "")
            if (response.status === 401) {
              throw new AuthError({
                message: `${options.id} 认证失败: ${errorText}`,
              })
            }
            if (response.status === 429) {
              const retryAfter = response.headers?.get?.("retry-after")
              const retryAfterMs = retryAfter ? parseInt(retryAfter, 10) * 1000 || 5000 : 5000
              throw new RateLimitError({
                message: `${options.id} 请求被限流: ${errorText}`,
                retryAfterMs,
              })
            }
            throw new ProviderError({
              message: `${options.id} API 错误 (${response.status}): ${errorText}`,
            })
          }

          if (!response.body) {
            throw new ProviderError({
              message: `${options.id} 响应无 body stream`,
            })
          }

          const reader = response.body.getReader() as ReadableStreamDefaultReader<Uint8Array>

          return streamReaderToChunks(reader).pipe(
            sseFraming,
            (frames) => parseOpenAIStream(frames, { requestTimeoutMs: 120_000 }),
          )
        },
        catch: (e) => {
          if (
            e instanceof AuthError ||
            e instanceof RateLimitError ||
            e instanceof ProviderError
          ) {
            return e as LLMError
          }
          return new ProviderError({
            message: `${options.id} 请求失败: ${e instanceof Error ? e.message : String(e)}`,
          })
        },
      }),
    )

  const generateFn = collectStream(streamFn)

  return makeProviderDescription({
    id: options.id,
    apiVersion: "v1",
    toolResultRole: OPENAI_TOOL_RESULT_ROLE,
    stream: streamFn,
    generate: generateFn,
    nativeTools: (registry?: unknown) => {
      const r = registry as
        | { toOpenAIFormat?: () => ReadonlyArray<unknown> }
        | undefined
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
}

// ============================================================================
// Anthropic Provider（独立实现，非 OpenAI 兼容）
// ============================================================================

export interface AnthropicProviderOptions {
  readonly apiKey: string
  readonly baseUrl?: string
}

/**
 * 将 LLMRequest.messages 转换为 Anthropic API 格式。
 * - system 消息被跳过（system 是 Anthropic 顶层参数）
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

/**
 * 创建 Anthropic Provider 的 LLMProviderService。
 *
 * HTTP 调用流程:
 * 1. POST {baseUrl}/v1/messages (stream=true)
 * 2. headers: x-api-key, anthropic-version: 2023-06-01
 * 3. body: { model, max_tokens, temperature, system, messages, stream, tools }
 * 4. 响应 → sseFraming → parseAnthropicStream → LLMEvent Stream
 */
export function makeAnthropicProvider(
  options: AnthropicProviderOptions,
): LLMProviderService {
  const baseUrl = options.baseUrl ?? "https://api.anthropic.com"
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

          // Task 5.2 (P2-D9.5.2): LLM endpoint 为配置驱动可信 URL，非 user-input URL，无需 SSRF 校验。
          const response = await fetch(url, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-api-key": options.apiKey,
              "anthropic-version": "2023-06-01",
            },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(60_000),
          })

          if (!response.ok) {
            const errorText = await response.text().catch(() => "")
            if (response.status === 401) {
              throw new AuthError({
                message: `Anthropic 认证失败: ${errorText}`,
              })
            }
            if (response.status === 429) {
              const retryAfter = response.headers?.get?.("retry-after")
              const retryAfterMs = retryAfter ? parseInt(retryAfter, 10) * 1000 || 5000 : 5000
              throw new RateLimitError({
                message: `Anthropic 请求被限流: ${errorText}`,
                retryAfterMs,
              })
            }
            throw new ProviderError({
              message: `Anthropic API 错误 (${response.status}): ${errorText}`,
            })
          }

          if (!response.body) {
            throw new ProviderError({
              message: "Anthropic 响应无 body stream",
            })
          }

          const reader = response.body.getReader() as ReadableStreamDefaultReader<Uint8Array>

          return streamReaderToChunks(reader).pipe(
            sseFraming,
            (frames) => parseAnthropicStream(frames, { requestTimeoutMs: 120_000 }),
          )
        },
        catch: (e) => {
          if (
            e instanceof AuthError ||
            e instanceof RateLimitError ||
            e instanceof ProviderError
          ) {
            return e as LLMError
          }
          return new ProviderError({
            message: `Anthropic 请求失败: ${e instanceof Error ? e.message : String(e)}`,
          })
        },
      }),
    )

  const generateFn = collectStream(streamFn)

  return makeProviderDescription({
    id: "anthropic",
    apiVersion: "v1",
    toolResultRole: ANTHROPIC_TOOL_RESULT_ROLE,
    stream: streamFn,
    generate: generateFn,
    nativeTools: (registry?: unknown) => {
      const r = registry as
        | { toAnthropicFormat?: () => ReadonlyArray<unknown> }
        | undefined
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
}
