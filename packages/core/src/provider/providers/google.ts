// @codepilot/core — Google Gemini Provider
// 对应 Google Generative Language API (generateContent / streamGenerateContent)
// 非 OpenAI 兼容格式，独立实现消息转换与 SSE 解析

import { Effect, Stream } from "effect"
import {
  AuthError,
  collectStream,
  type LLMError,
  type LLMEvent,
  type LLMProviderService,
  type LLMRequest,
  makeProviderDescription,
  OPENAI_TOOL_RESULT_ROLE,
  ProviderError,
  RateLimitError,
  sseFraming,
  type ToolCall,
} from "@codepilot/llm"
import type { ProviderConfig } from "../types"
import { streamReaderToChunks } from "./base-openai"

// ============================================================================
// Gemini 消息格式转换
// ============================================================================

interface GeminiPart {
  readonly text?: string
  readonly functionCall?: { readonly name: string; readonly args: Record<string, unknown> }
}

interface GeminiContent {
  readonly role: "user" | "model"
  readonly parts: ReadonlyArray<GeminiPart>
}

/**
 * 将 LLMRequest.messages 转换为 Gemini contents 格式。
 * - role: user → "user", assistant → "model", system → 跳过（用 systemInstruction）
 * - content 字符串 → parts: [{text}]
 */
function convertMessagesForGemini(
  messages: ReadonlyArray<{ role: string; content: string | unknown }>,
): ReadonlyArray<GeminiContent> {
  const result: GeminiContent[] = []
  for (const msg of messages) {
    if (msg.role === "system") continue
    const role: "user" | "model" = msg.role === "assistant" ? "model" : "user"
    const content = msg.content
    if (typeof content === "string") {
      result.push({ role, parts: [{ text: content }] })
    } else if (
      content !== null &&
      typeof content === "object" &&
      "parts" in content
    ) {
      result.push(content as GeminiContent)
    } else {
      result.push({ role, parts: [{ text: String(content) }] })
    }
  }
  return result
}

// ============================================================================
// Gemini SSE 响应解析
// ============================================================================

interface GeminiChunk {
  readonly candidates?: ReadonlyArray<{
    readonly content?: { readonly parts?: ReadonlyArray<GeminiPart> }
    readonly finishReason?: string
  }>
  readonly usageMetadata?: { readonly promptTokenCount?: number; readonly candidatesTokenCount?: number }
}

let geminiTcCounter = 0

function parseGeminiFrame(data: string): ReadonlyArray<LLMEvent> {
  const events: LLMEvent[] = []
  if (data === "" || data === "[DONE]") return events
  try {
    const chunk = JSON.parse(data) as GeminiChunk
    const candidate = chunk.candidates?.[0]
    if (candidate?.content?.parts) {
      for (const part of candidate.content.parts) {
        if (part.text) {
          events.push({ _tag: "TextDelta", text: part.text })
        }
        if (part.functionCall) {
          events.push({
            _tag: "ToolCall",
            id: `gemini-tc-${++geminiTcCounter}`,
            name: part.functionCall.name,
            arguments: part.functionCall.args,
          })
        }
      }
    }
    if (chunk.usageMetadata) {
      events.push({
        _tag: "Usage",
        inputTokens: chunk.usageMetadata.promptTokenCount ?? 0,
        outputTokens: chunk.usageMetadata.candidatesTokenCount ?? 0,
      })
    }
    if (candidate?.finishReason) {
      events.push({ _tag: "Done", stopReason: candidate.finishReason })
    }
  } catch {
    // 忽略解析失败的帧
  }
  return events
}

// ============================================================================
// makeGoogleProvider — 创建 Google Gemini Provider Service
// ============================================================================

/**
 * 创建 Google Gemini Provider 的 LLMProviderService。
 *
 * HTTP 调用流程:
 * 1. POST {baseUrl}/v1beta/models/{model}:streamGenerateContent?alt=sse&key={apiKey}
 * 2. headers: content-type: application/json
 * 3. body: { contents, systemInstruction, tools, generationConfig }
 * 4. 响应 → sseFraming → 自定义 Gemini 解析 → LLMEvent Stream
 *
 * 错误映射:
 * - 401/403 → AuthError
 * - 429 → RateLimitError
 * - 其他 → ProviderError
 */
export function makeGoogleProvider(
  apiKey: string,
  baseUrl: string,
): LLMProviderService {
  const streamFn = (request: LLMRequest): Stream.Stream<LLMEvent, LLMError> =>
    Stream.unwrap(
      Effect.tryPromise({
        try: async () => {
          if (!apiKey) {
            throw new AuthError({ message: `Google API key is not configured` })
          }
          const model = request.model.model
          const url = `${baseUrl}/v1beta/models/${model}:streamGenerateContent?alt=sse`

          const body: Record<string, unknown> = {
            contents: convertMessagesForGemini(request.messages),
            generationConfig: {
              maxOutputTokens: request.maxTokens,
              temperature: request.temperature,
            },
          }
          if (request.systemPrompt) {
            body.systemInstruction = { parts: [{ text: request.systemPrompt }] }
          }
          if (request.tools.length > 0) {
            body.tools = [{ functionDeclarations: request.tools }]
          }

          // Task 5.2 (P2-D9.5.2): LLM endpoint 为配置驱动可信 URL，非 user-input URL，无需 SSRF 校验。
          const response = await fetch(url, {
            method: "POST",
            headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(60_000),
          })

          if (!response.ok) {
            const errorText = await response.text().catch(() => "")
            if (response.status === 401 || response.status === 403) {
              throw new AuthError({
                message: `Google API 认证失败: ${errorText}`,
              })
            }
            if (response.status === 429) {
              const retryAfter = response.headers?.get?.("retry-after")
              const retryAfterMs = retryAfter ? parseInt(retryAfter, 10) * 1000 || 5000 : 5000
              throw new RateLimitError({
                message: `Google API 请求被限流: ${errorText}`,
                retryAfterMs,
              })
            }
            throw new ProviderError({
              message: `Google API 错误 (${response.status}): ${errorText}`,
            })
          }

          if (!response.body) {
            throw new ProviderError({ message: "Google API 响应无 body stream" })
          }

          const reader = response.body.getReader() as ReadableStreamDefaultReader<Uint8Array>

          // Gemini 使用 alt=sse 返回标准 SSE 格式，可复用 sseFraming
          return streamReaderToChunks(reader).pipe(
            sseFraming,
            (frames) =>
              frames.pipe(
                Stream.mapEffect((frame) =>
                  Effect.try({
                    try: () => parseGeminiFrame(frame.data),
                    catch: (e) =>
                      new ProviderError({
                        message: `Gemini SSE 解析失败: ${String(e)}`,
                      }),
                  }),
                ),
                Stream.flatMap((events) => Stream.fromIterable(events)),
                Stream.timeout(120_000),
              ),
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
            message: `Google API 请求失败: ${e instanceof Error ? e.message : String(e)}`,
          })
        },
      }),
    )

  const generateFn = collectStream(streamFn)

  return makeProviderDescription({
    id: "google",
    apiVersion: "v1beta",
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

// ============================================================================
// 工厂函数（供 registry 调用）
// ============================================================================

export function googleFactory(
  config: ProviderConfig,
): Effect.Effect<LLMProviderService, never, never> {
  return Effect.succeed(
    makeGoogleProvider(
      config.apiKey ?? process.env["GOOGLE_API_KEY"] ?? process.env["GEMINI_API_KEY"] ?? "",
      config.baseUrl || "https://generativelanguage.googleapis.com",
    ),
  )
}
