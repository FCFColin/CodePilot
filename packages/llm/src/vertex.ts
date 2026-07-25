// @codepilot/llm — Google Cloud Vertex AI Provider 具体实现
// 通过 @anthropic-ai/vertex-sdk 调用 Vertex AI 上的 Anthropic Claude 模型
// SDK 事件格式与 Anthropic 原生 SSE 一致，复用 bedrock.ts 中的事件转换逻辑

import { Effect, Layer, Stream } from "effect"
import {
  ANTHROPIC_TOOL_RESULT_ROLE,
  collectStream,
  handleStreamError,
  LLMProvider,
  makeProviderDescription,
  type LLMProviderService,
} from "./provider"
import {
  type LLMError,
  type LLMEvent,
  type LLMRequest,
  ProviderError,
  type ToolCall,
} from "./types"
import { convertMessagesForAnthropic } from "./anthropic"
import {
  makeAnthropicStreamState,
  mapAnthropicSdkError,
  translateAnthropicSdkEvent,
} from "./anthropic-sdk-events"

// ============================================================================
// Vertex 配置
// ============================================================================

export interface VertexConfig {
  /** Google Cloud project ID */
  readonly projectId: string
  /** GCP location（如 "us-east5"） */
  readonly location: string
  /** 自定义 base URL（可选，用于代理 / 测试） */
  readonly baseUrl?: string
}

// ============================================================================
// SDK 动态加载
// ============================================================================

const VERTEX_SDK = "@anthropic-ai/vertex-sdk"

let sdkPromise: Promise<unknown> | null = null

async function loadVertexSdk<T = unknown>(): Promise<T> {
  if (!sdkPromise) {
    sdkPromise = import(/* @vite-ignore */ VERTEX_SDK).catch((e) => {
      sdkPromise = null
      throw new ProviderError({
        message: `加载 Vertex SDK 失败（请安装 ${VERTEX_SDK}）: ${e instanceof Error ? e.message : String(e)}`,
      })
    })
  }
  return sdkPromise as Promise<T>
}

// ============================================================================
// makeVertexLive — 创建 Vertex Provider Layer
// ============================================================================

/**
 * 创建 VertexLive Layer。
 *
 * 调用流程:
 * 1. 动态加载 @anthropic-ai/vertex-sdk
 * 2. 构造 AnthropicVertex 客户端（GCP 凭证由 SDK 自动解析）
 * 3. client.messages.stream(params) 返回异步可迭代事件流
 * 4. 每个 SDK 事件 → translateAnthropicSdkEvent → LLMEvent
 *
 * 错误映射:
 * - 401/403 → AuthError
 * - 429 → RateLimitError
 * - SDK 未安装 → ProviderError
 * - 其他 → ProviderError
 */
export function makeVertexLive(config: VertexConfig): Layer.Layer<LLMProvider> {
  const streamFn = (request: LLMRequest): Stream.Stream<LLMEvent, LLMError> =>
    Stream.unwrap(
      Effect.tryPromise({
        try: async () => {
          const sdk = await loadVertexSdk<{
            AnthropicVertex: new (opts: Record<string, unknown>) => {
              messages: {
                stream: (params: Record<string, unknown>) => AsyncIterable<Record<string, unknown>>
              }
            }
          }>()
          const clientOpts: Record<string, unknown> = {
            region: config.location,
            projectId: config.projectId,
          }
          if (config.baseUrl) clientOpts.baseURL = config.baseUrl

          const client = new sdk.AnthropicVertex(clientOpts)

          const params: Record<string, unknown> = {
            model: request.model.model,
            max_tokens: request.maxTokens,
            temperature: request.temperature,
            messages: convertMessagesForAnthropic(request.messages),
            stream: true,
          }
          if (request.systemPrompt) params.system = request.systemPrompt
          if (request.tools.length > 0) params.tools = request.tools

          const messageStream = client.messages.stream(params)
          const state = makeAnthropicStreamState()

          return Stream.async<LLMEvent, LLMError>((emit) => {
            ;(async () => {
              try {
                for await (const event of messageStream) {
                  const events = translateAnthropicSdkEvent(event, state)
                  for (const ev of events) emit.single(ev)
                }
                emit.end()
              } catch (e) {
                emit.fail(mapAnthropicSdkError(e, "Vertex"))
              }
            })()
          })
        },
        catch: (e) => handleStreamError(e, "Vertex"),
      }),
    )

  const generateFn = collectStream(streamFn)

  const service: LLMProviderService = makeProviderDescription({
    id: "vertex",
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

  return Layer.effect(LLMProvider, Effect.sync(() => service))
}

/** 默认 VertexLive Layer（从环境变量读取配置）。 */
export const VertexLive: Layer.Layer<LLMProvider> = makeVertexLive({
  projectId: process.env["GOOGLE_PROJECT_ID"] ?? process.env["GOOGLE_CLOUD_PROJECT"] ?? "",
  location: process.env["GOOGLE_LOCATION"] ?? process.env["GOOGLE_CLOUD_LOCATION"] ?? "us-east5",
  baseUrl: process.env["VERTEX_BASE_URL"],
})
