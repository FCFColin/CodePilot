// @codepilot/llm — AWS Bedrock Provider 具体实现
// 通过 @anthropic-ai/bedrock-sdk 调用 Bedrock 上的 Anthropic Claude 模型
// SDK 事件格式与 Anthropic 原生 SSE 一致，复用 Anthropic 消息转换逻辑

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
// P2-3-1: 事件翻译器已提取到 ./anthropic-sdk-events.ts（可独立测试，不依赖 ./anthropic）
import {
  translateAnthropicSdkEvent,
  makeAnthropicStreamState,
  mapAnthropicSdkError,
} from "./anthropic-sdk-events"
// Re-export for backward compatibility（vertex.ts 仍从 ./bedrock 导入）
export {
  translateAnthropicSdkEvent,
  makeAnthropicStreamState,
  mapAnthropicSdkError,
  type AnthropicStreamState,
} from "./anthropic-sdk-events"

// ============================================================================
// Bedrock 配置
// ============================================================================

export interface BedrockConfig {
  /** AWS region（如 "us-east-1"） */
  readonly region: string
  /** AWS profile（可选，默认走 AWS SDK 凭证链） */
  readonly profile?: string
  /** 自定义 base URL（可选，用于代理 / 测试） */
  readonly baseUrl?: string
}

// ============================================================================
// SDK 动态加载（变量 specifier 避免 build 时解析，网络受限环境下不阻塞构建）
// ============================================================================

const BEDROCK_SDK = "@anthropic-ai/bedrock-sdk"

let sdkPromise: Promise<unknown> | null = null

async function loadBedrockSdk<T = unknown>(): Promise<T> {
  if (!sdkPromise) {
    // 使用变量 specifier 让 tsup/bun 将其保留为运行时动态 import
    sdkPromise = import(/* @vite-ignore */ BEDROCK_SDK).catch((e) => {
      sdkPromise = null // 允许后续重试
      throw new ProviderError({
        message: `加载 Bedrock SDK 失败（请安装 ${BEDROCK_SDK}）: ${e instanceof Error ? e.message : String(e)}`,
      })
    })
  }
  return sdkPromise as Promise<T>
}

// ============================================================================
// 事件翻译器 + 错误映射 — 已提取到 ./anthropic-sdk-events.ts（P2-3-1）
// 详见上方 import + re-export。bedrock.ts 仅保留 Provider 实现。
// ============================================================================

// ============================================================================
// makeBedrockLive — 创建 Bedrock Provider Layer
// ============================================================================

/**
 * 创建 BedrockLive Layer。
 *
 * 调用流程:
 * 1. 动态加载 @anthropic-ai/bedrock-sdk
 * 2. 构造 AnthropicBedrock 客户端（AWS 凭证由 SDK 自动解析）
 * 3. client.messages.stream(params) 返回异步可迭代事件流
 * 4. 每个 SDK 事件 → translateAnthropicSdkEvent → LLMEvent
 *
 * 错误映射:
 * - 401/403 → AuthError
 * - 429 → RateLimitError
 * - SDK 未安装 → ProviderError
 * - 其他 → ProviderError
 */
export function makeBedrockLive(config: BedrockConfig): Layer.Layer<LLMProvider> {
  const streamFn = (request: LLMRequest): Stream.Stream<LLMEvent, LLMError> =>
    Stream.unwrap(
      Effect.tryPromise({
        try: async () => {
          const sdk = await loadBedrockSdk<{
            AnthropicBedrock: new (opts: Record<string, unknown>) => {
              messages: {
                stream: (params: Record<string, unknown>) => AsyncIterable<Record<string, unknown>>
              }
            }
          }>()
          const clientOpts: Record<string, unknown> = { region: config.region }
          if (config.profile) clientOpts.profile = config.profile
          if (config.baseUrl) clientOpts.baseURL = config.baseUrl

          const client = new sdk.AnthropicBedrock(clientOpts)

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
                emit.fail(mapAnthropicSdkError(e, "Bedrock"))
              }
            })()
          })
        },
        catch: (e) => handleStreamError(e, "Bedrock"),
      }),
    )

  const generateFn = collectStream(streamFn)

  const service: LLMProviderService = makeProviderDescription({
    id: "bedrock",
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

/** 默认 BedrockLive Layer（从环境变量读取配置）。 */
export const BedrockLive: Layer.Layer<LLMProvider> = makeBedrockLive({
  region: process.env["AWS_REGION"] ?? process.env["AWS_DEFAULT_REGION"] ?? "us-east-1",
  profile: process.env["AWS_PROFILE"],
  baseUrl: process.env["BEDROCK_BASE_URL"],
})
