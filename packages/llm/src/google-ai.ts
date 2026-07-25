// @codepilot/llm — Google AI (Gemini) Provider 具体实现
// 通过 @google/generative-ai 调用 Google Gemini 系列模型
// Gemini 流式协议与 Anthropic/OpenAI 不同，使用独立的 chunk 翻译逻辑

import { Effect, Layer, Stream } from "effect"
import {
  collectStream,
  handleStreamError,
  LLMProvider,
  makeProviderDescription,
  type LLMProviderService,
} from "./provider"
import {
  AuthError,
  type LLMError,
  type LLMEvent,
  type LLMRequest,
  ProviderError,
  RateLimitError,
  type ToolCall,
} from "./types"
// makeSecretStr no longer needed — apiKey is now plain string

// ============================================================================
// Google AI 配置
// ============================================================================

export interface GoogleAIConfig {
readonly apiKey: string
}

// ============================================================================
// SDK 动态加载
// ============================================================================

const GOOGLE_AI_SDK = "@google/generative-ai"

let sdkPromise: Promise<unknown> | null = null

async function loadGoogleAISdk<T = unknown>(): Promise<T> {
  if (!sdkPromise) {
    sdkPromise = import(/* @vite-ignore */ GOOGLE_AI_SDK).catch((e) => {
      sdkPromise = null
      throw new ProviderError({
        message: `加载 Google AI SDK 失败（请安装 ${GOOGLE_AI_SDK}）: ${e instanceof Error ? e.message : String(e)}`,
      })
    })
  }
  return sdkPromise as Promise<T>
}

// ============================================================================
// 消息格式转换：LLMRequest.messages → Gemini contents
// ============================================================================

/**
 * 将 LLMRequest.messages 转换为 Gemini API 格式。
 * - system 消息跳过（system 是 Gemini 顶层 systemInstruction 参数）
 * - assistant → model
 * - 其他角色透传
 * - content 字符串 → parts: [{ text }]
 * - content 对象（provider-native）→ 透传
 */
export function convertMessagesForGoogleAI(
  messages: ReadonlyArray<{ role: string; content: string | unknown }>,
): ReadonlyArray<Record<string, unknown>> {
  const result: Record<string, unknown>[] = []
  for (const msg of messages) {
    if (msg.role === "system") continue
    const role = msg.role === "assistant" ? "model" : msg.role
    const content = msg.content
    if (content !== null && typeof content === "object" && "role" in content) {
      // provider-native 格式，透传
      result.push(content as Record<string, unknown>)
    } else if (typeof content === "string") {
      result.push({ role, parts: [{ text: content }] })
    } else {
      result.push({ role, parts: [{ text: String(content ?? "") }] })
    }
  }
  return result
}

// ============================================================================
// Gemini chunk → LLMEvent 转换
// ============================================================================

interface GeminiChunkLike {
  text?: () => string
  candidates?: ReadonlyArray<{
    content?: { parts?: ReadonlyArray<Record<string, unknown>> }
    finishReason?: string
  }>
  usageMetadata?: {
    promptTokenCount?: number
    candidatesTokenCount?: number
    totalTokenCount?: number
  }
}

/** 生成唯一 tool call ID（Gemini 不返回 ID，需自行生成）。 */
function generateToolCallId(): string {
  return `tc-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

/** 将 Gemini 流式 chunk 转换为 LLMEvent 数组。 */
function translateGeminiChunk(chunk: GeminiChunkLike): ReadonlyArray<LLMEvent> {
  const events: LLMEvent[] = []

  // 文本内容
  if (typeof chunk.text === "function") {
    try {
      const text = chunk.text()
      if (text) {
        events.push({ _tag: "TextDelta", text })
      }
    } catch {
      // chunk.text() 在仅有 functionCall 时会抛错，忽略
    }
  }

  // 工具调用 + finishReason
  const candidates = chunk.candidates ?? []
  for (const candidate of candidates) {
    const parts = candidate.content?.parts ?? []
    for (const part of parts) {
      const functionCall = part["functionCall"] as { name?: string; args?: Record<string, unknown> } | undefined
      if (functionCall && functionCall.name) {
        events.push({
          _tag: "ToolCall",
          id: generateToolCallId(),
          name: functionCall.name,
          arguments: functionCall.args ?? {},
        })
      }
    }
  }

  // 用量
  const usage = chunk.usageMetadata
  if (usage) {
    events.push({
      _tag: "Usage",
      inputTokens: usage.promptTokenCount ?? 0,
      outputTokens: usage.candidatesTokenCount ?? 0,
    })
  }

  return events
}

// ============================================================================
// SDK 错误映射
// ============================================================================

function mapGoogleAIError(e: unknown): LLMError {
  if (e instanceof AuthError || e instanceof RateLimitError || e instanceof ProviderError) {
    return e
  }
  // Google API 错误通常包含 status code 或 message 中的关键词
  const msg = e instanceof Error ? e.message : String(e)
  const status = (e as { status?: number; code?: number } | null)?.status ?? (e as { code?: number } | null)?.code
  if (status === 401 || status === 403 || msg.includes("API key not valid")) {
    return new AuthError({ message: `Google AI 认证失败: ${msg}` })
  }
  if (status === 429 || msg.includes("quota") || msg.includes("rate limit")) {
    return new RateLimitError({ message: `Google AI 请求被限流: ${msg}`, retryAfterMs: 5000 })
  }
  return new ProviderError({ message: `Google AI 请求失败: ${msg}` })
}

// ============================================================================
// makeGoogleAILive — 创建 Google AI Provider Layer
// ============================================================================

/**
 * 创建 GoogleAILive Layer。
 *
 * 调用流程:
 * 1. 动态加载 @google/generative-ai
 * 2. 构造 GoogleGenerativeAI 客户端
 * 3. model.generateContentStream(params) 返回流式结果
 * 4. 每个 chunk → translateGeminiChunk → LLMEvent
 *
 * 错误映射:
 * - 401/403 / "API key not valid" → AuthError
 * - 429 / quota / rate limit → RateLimitError
 * - SDK 未安装 → ProviderError
 * - 其他 → ProviderError
 */
export function makeGoogleAILive(config: GoogleAIConfig): Layer.Layer<LLMProvider> {
  const streamFn = (request: LLMRequest): Stream.Stream<LLMEvent, LLMError> =>
    Stream.unwrap(
      Effect.tryPromise({
        try: async () => {
          const sdk = await loadGoogleAISdk<{
            GoogleGenerativeAI: new (apiKey: string) => {
              getGenerativeModel: (opts: Record<string, unknown>) => {
                generateContentStream: (params: Record<string, unknown>) => Promise<{
                  stream: AsyncIterable<GeminiChunkLike>
                }>
              }
            }
          }>()
          const genAI = new sdk.GoogleGenerativeAI(config.apiKey)
          const modelOpts: Record<string, unknown> = { model: request.model.model }
          if (request.systemPrompt) {
            modelOpts.systemInstruction = request.systemPrompt
          }
          const model = genAI.getGenerativeModel(modelOpts)

          const params: Record<string, unknown> = {
            contents: convertMessagesForGoogleAI(request.messages),
            generationConfig: {
              maxOutputTokens: request.maxTokens,
              temperature: request.temperature,
            },
          }
          if (request.tools.length > 0) {
            // Gemini 使用 functionDeclarations 包装
            params.tools = [{ functionDeclarations: request.tools }]
          }

          const result = await model.generateContentStream(params)

          return Stream.async<LLMEvent, LLMError>((emit) => {
            ;(async () => {
              try {
                for await (const chunk of result.stream) {
                  const events = translateGeminiChunk(chunk)
                  for (const ev of events) emit.single(ev)
                }
                emit.single({ _tag: "Done", stopReason: "stop" })
                emit.end()
              } catch (e) {
                emit.fail(mapGoogleAIError(e))
              }
            })()
          })
        },
        catch: (e) => handleStreamError(e, "Google AI"),
      }),
    )

  const generateFn = collectStream(streamFn)

  const service: LLMProviderService = makeProviderDescription({
    id: "google-ai",
    apiVersion: "v1",
    // Gemini 工具结果以 functionResponse 形式嵌入 user 消息
    toolResultRole: "user",
    stream: streamFn,
    generate: generateFn,
    nativeTools: (registry?: unknown) => {
      // 期望 registry 为 { functionDeclarations: [...] } 或数组
      if (Array.isArray(registry)) return registry
      const r = registry as { toGoogleFormat?: () => ReadonlyArray<unknown> } | undefined
      if (r && typeof r.toGoogleFormat === "function") {
        return r.toGoogleFormat()
      }
      return []
    },
    formatToolResult: (role: string, toolCallId: string, content: string) => ({
      role,
      parts: [{ functionResponse: { name: toolCallId, response: { result: content } } }],
    }),
    formatAssistantMessage: (text: string, toolCalls: ReadonlyArray<ToolCall>) => {
      const parts: Record<string, unknown>[] = []
      if (text) {
        parts.push({ text })
      }
      for (const tc of toolCalls) {
        parts.push({ functionCall: { name: tc.name, args: tc.arguments } })
      }
      return { role: "model", parts }
    },
  })

  return Layer.effect(LLMProvider, Effect.sync(() => service))
}

/** 默认 GoogleAILive Layer（从环境变量读取配置）。 */
export const GoogleAILive: Layer.Layer<LLMProvider> = makeGoogleAILive({
  apiKey: process.env["GOOGLE_API_KEY"] ?? process.env["GEMINI_API_KEY"] ?? "",
})
