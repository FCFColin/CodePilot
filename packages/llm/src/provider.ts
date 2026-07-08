// @codepilot/llm — LLM Provider 抽象接口
// 对应 Python: providers.base.BaseProvider + ProviderProtocol
// 全盘 Effect-TS (ADR-024): 用 Context.Tag Service + Stream 表达

import { Context, Effect, pipe, Stream } from "effect"
import { sseFraming, type SSEFrame } from "./sse"
import { AuthError, LLMError, LLMEvent, LLMRequest, ProviderError, RateLimitError, type ToolCall, type Usage } from "./types"

// ============================================================================
// LLMProviderService — Effect Context Service
// 对应 Python BaseProvider.chat(messages, tools, system_prompt, stream) -> AsyncIterator[AgentEvent]
// ============================================================================

export interface LLMProviderService {
  /** provider 标识（如 "anthropic" / "openai-compat"） */
  readonly id: string
  /** API 版本（对应 Python BaseProvider.api_version，默认 "v1"） */
  readonly apiVersion: string
  /** 工具结果消息在该 provider 协议中的角色（OpenAI="tool"，Anthropic="user"） */
  readonly toolResultRole: string
  /** 流式对话：返回 LLMEvent 事件流。 */
  readonly stream: (request: LLMRequest) => Stream.Stream<LLMEvent, LLMError>
  /** 非流式对话（一次性收集为事件数组）。 */
  readonly generate: (request: LLMRequest) => Effect.Effect<ReadonlyArray<LLMEvent>, LLMError>
  /** 返回 provider 原生格式的工具定义列表（默认空）。 */
  readonly nativeTools: (registry?: unknown) => ReadonlyArray<unknown>
  /** 将工具执行结果格式化为 provider 原生消息。 */
  readonly formatToolResult: (role: string, toolCallId: string, content: string) => unknown
  /** 将 assistant 文本与工具调用格式化为 provider 原生消息。 */
  readonly formatAssistantMessage: (text: string, toolCalls: ReadonlyArray<ToolCall>) => unknown
}

export class LLMProvider extends Context.Tag("LLMProvider")<
  LLMProvider,
  LLMProviderService
>() {}

// ============================================================================
// 辅助：默认 api_version / tool_result_role
// ============================================================================

export const DEFAULT_API_VERSION = "v1"
export const OPENAI_TOOL_RESULT_ROLE = "tool"
export const ANTHROPIC_TOOL_RESULT_ROLE = "user"

/** 从 fetch Response body 构造 LLM Event Stream（复用流式解析管道）。 */
export function streamFromResponse(
  response: Response,
  parseFn: (frames: Stream.Stream<SSEFrame>) => Stream.Stream<LLMEvent, LLMError>,
  label: string,
): Stream.Stream<LLMEvent, LLMError> {
  if (!response.body) {
    throw new ProviderError({ message: `${label}响应无 body stream` })
  }
  const reader = response.body.getReader()
  const chunkStream: Stream.Stream<Uint8Array, never> = Stream.async<Uint8Array>((emit) => {
    ;(async () => {
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          emit.single(value!)
        }
        emit.end()
      } catch (e) {
        emit.end()
      }
    })()
  })
  return sseFraming(chunkStream).pipe((frames) => parseFn(frames))
}

/** 统一的 fetch 错误处理（401/429/其他 → LLMError）。 */
export function handleStreamError(e: unknown, label: string): LLMError {
  if (e instanceof AuthError || e instanceof RateLimitError || e instanceof ProviderError) {
    return e
  }
  return new ProviderError({
    message: `${label}请求失败: ${e instanceof Error ? e.message : String(e)}`,
  })
}

/** 创建一个最小可用的 provider 描述对象（供具体 provider 实现复用默认值）。 */
export function makeProviderDescription(input: {
  id: string
  stream: LLMProviderService["stream"]
  generate: LLMProviderService["generate"]
  nativeTools?: LLMProviderService["nativeTools"]
  formatToolResult: LLMProviderService["formatToolResult"]
  formatAssistantMessage: LLMProviderService["formatAssistantMessage"]
  apiVersion?: string
  toolResultRole?: string
}): LLMProviderService {
  return {
    id: input.id,
    apiVersion: input.apiVersion ?? DEFAULT_API_VERSION,
    toolResultRole: input.toolResultRole ?? OPENAI_TOOL_RESULT_ROLE,
    stream: input.stream,
    generate: input.generate,
    nativeTools: input.nativeTools ?? (() => []),
    formatToolResult: input.formatToolResult,
    formatAssistantMessage: input.formatAssistantMessage,
  }
}

/** 将流式 provider 适配为 generate（收集为数组）。 */
export function collectStream(
  streamFn: LLMProviderService["stream"],
): LLMProviderService["generate"] {
  return (request) =>
    Stream.runCollect(streamFn(request)).pipe(
      Effect.map((arr) => Array.from(arr) as ReadonlyArray<LLMEvent>),
    )
}

// 重新导出常用类型，方便调用方
export type { LLMError, LLMEvent, LLMRequest, ToolCall, Usage } from "./types"
