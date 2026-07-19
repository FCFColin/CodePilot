// packages/core/src/provider/side-query.ts
// Task P1-11: SideQuery Out-of-Band 查询通道
// Task 2.4: 从 Context.Tag 降级为函数（createSideQuery）
//
// 设计对标 langcli `utils/sideQuery.ts`：
// - 隔离主上下文：不写入主 SessionStore，不读取主 session 历史
// - 直接调用 LLMProviderService（不经 AgentLoop）
// - 默认 maxTokens=1000，默认 30s 超时
// - 并发安全：多个 sideQuery 可并行执行（无共享可变状态）
//
// 3 个内置用途（purpose 字段决定默认 system prompt）：
// - permission_explainer：解释为什么工具调用需要权限审批
// - session_search：搜索 session 历史（caller 在 prompt 中提供上下文）
// - model_validation：验证 model 是否支持某能力

import { Duration, Effect, Schema, Stream } from "effect"
import type { LLMError, LLMEvent, LLMProviderService, LLMRequest } from "@codepilot/llm"
import { LLMProviderRegistry, ProviderUnavailableError } from "./service"
import type { TokenUsage } from "@codepilot/shared"

// ============================================================================
// 错误类型
// ============================================================================

/** SideQuery 错误（provider 不可用 / LLM 调用失败 / 超时） */
export class SideQueryError extends Schema.TaggedError<SideQueryError>()(
  "SideQueryError",
  {
    message: Schema.String,
    purpose: Schema.String,
    cause: Schema.optional(Schema.Unknown),
  },
) {}

// ============================================================================
// 类型定义
// ============================================================================

/** 内置用途 */
export type SideQueryPurpose =
  | "permission_explainer"
  | "session_search"
  | "model_validation"
  | "general"

/** SideQuery 输入 */
export interface SideQueryInput {
  /** 用户 prompt（不含 system prompt；仅此 prompt 作为 LLM 输入，不读取主 session 历史） */
  readonly prompt: string
  /** 自定义 system prompt（覆盖 purpose 默认值） */
  readonly systemPrompt?: string
  /** 模型名（默认用主 session 的 model） */
  readonly model?: string
  /** 最大 tokens（默认 1000，避免大查询消耗过多） */
  readonly maxTokens?: number
  /** 用途（决定默认 system prompt） */
  readonly purpose: SideQueryPurpose
  /** 超时毫秒（默认 30000） */
  readonly timeoutMs?: number
  /** 温度（默认 0，确定性输出） */
  readonly temperature?: number
}

/** SideQuery 结果 */
export interface SideQueryResult {
  /** LLM 生成的文本 */
  readonly text: string
  /** Token 用量 */
  readonly usage: TokenUsage
}

// ============================================================================
// 默认 system prompts（按 purpose）
// ============================================================================

const DEFAULT_SYSTEM_PROMPTS: Record<SideQueryPurpose, string> = {
  permission_explainer: `You are a security and permissions expert. Given a tool name and its parameters, explain in natural language why this tool call requires user approval. Focus on:
- What sensitive resource the tool accesses (filesystem, network, process, etc.)
- What potential risk the specific parameters pose
- Why the operation is not safe to auto-approve
Be concise (2-4 sentences). Respond in the user's language.`,

  session_search: `You are a session history search assistant. Given a search query and session content (with message IDs), return a list of message IDs most relevant to the query. Format your response as a JSON array of message ID strings, e.g. ["msg-1", "msg-3"]. If no messages are relevant, return [].`,

  model_validation: `You are a model capability expert. Given a model name and a capability, determine whether the model supports that capability. Respond in the format: "true|false - reason". Capabilities include: toolCall, vision, reasoning, streaming, promptCache.`,

  general: "You are a helpful assistant. Respond concisely.",
}

// ============================================================================
// 默认参数
// ============================================================================

const DEFAULT_MAX_TOKENS = 1000
const DEFAULT_TIMEOUT_MS = 30_000
const DEFAULT_TEMPERATURE = 0

// ============================================================================
// SideQuery 接口（函数式）
// ============================================================================

/**
 * SideQuery — Out-of-Band 查询通道（函数式实现）。
 *
 * 隔离保证：
 * - 不调用 SessionStore（不读取/写入主 session 历史）
 * - 不经 AgentLoop（直接调用 LLMProviderService.stream）
 * - 仅使用 prompt + systemPrompt 作为 LLM 输入
 * - 默认 30s 超时，默认 maxTokens=1000
 *
 * 并发安全：多个 query() 调用可并行执行，无共享可变状态。
 */
export interface SideQuery {
  /**
   * 执行 side query（隔离于主 session 上下文）。
   *
   * @param input 查询输入（prompt + purpose + 可选参数）
   * @returns SideQueryResult（text + usage），失败时返回 SideQueryError
   */
  readonly query: (
    input: SideQueryInput,
  ) => Effect.Effect<SideQueryResult, SideQueryError>
}

// ============================================================================
// 内部：累积 LLMEvent → SideQueryResult
// ============================================================================

interface SideQueryAccumulator {
  readonly text: string
  readonly inputTokens: number
  readonly outputTokens: number
}

/**
 * 累积 LLMEvent 数组为 SideQuery 结果。
 *
 * 仅提取 TextDelta（文本）和 Usage（token 用量）；
 * 忽略 ThinkingDelta / ToolCall / Done（sideQuery 仅需文本响应）。
 */
function accumulateSideQueryEvents(
  events: ReadonlyArray<LLMEvent>,
): SideQueryAccumulator {
  let text = ""
  let inputTokens = 0
  let outputTokens = 0
  for (const ev of events) {
    switch (ev._tag) {
      case "TextDelta":
        text += ev.text
        break
      case "Usage":
        inputTokens += ev.inputTokens
        outputTokens += ev.outputTokens
        break
      // 忽略 ThinkingDelta / ToolCall / Done（sideQuery 仅需文本）
    }
  }
  return { text, inputTokens, outputTokens }
}

// ============================================================================
// createSideQuery — 工厂函数（原 SideQueryLive Layer）
// ============================================================================

/**
 * 创建 SideQuery 实例（函数式，原 SideQueryLive Layer 的等价物）。
 *
 * 依赖 LLMProviderRegistry（获取激活的 LLMProviderService）。
 * 不依赖 SessionStore / AgentLoop，实现上下文隔离。
 */
export const createSideQuery = (
  registry: typeof LLMProviderRegistry.Service,
): SideQuery => ({
  query: (input: SideQueryInput) =>
    Effect.gen(function* () {
      // 1. 获取 provider（不经 AgentLoop，直接从 registry）
      const provider: LLMProviderService = yield* registry
        .getActive()
        .pipe(
          Effect.mapError(
            (e: ProviderUnavailableError) =>
              new SideQueryError({
                message: `Provider 不可用: ${e.reason}`,
                purpose: input.purpose,
                cause: e,
              }),
          ),
        )

      // 2. 解析 model（默认用主 session 的 model）
      const model: string = input.model ?? (yield* registry.getModel())
      if (!model) {
        return yield* Effect.fail<SideQueryError>(
          new SideQueryError({
            message: "未指定 model 且主 session 无激活 model",
            purpose: input.purpose,
          }),
        )
      }

      // 3. 解析参数（应用默认值）
      const systemPrompt: string =
        input.systemPrompt ?? DEFAULT_SYSTEM_PROMPTS[input.purpose]
      const maxTokens: number = input.maxTokens ?? DEFAULT_MAX_TOKENS
      const temperature: number = input.temperature ?? DEFAULT_TEMPERATURE
      const timeoutMs: number = input.timeoutMs ?? DEFAULT_TIMEOUT_MS

      // 4. 构造 LLMRequest（仅 prompt + systemPrompt，无主 session 历史）
      const request: LLMRequest = {
        model: { provider: provider.id, model },
        messages: [{ role: "user", content: input.prompt }],
        systemPrompt,
        tools: [],
        stream: true,
        maxTokens,
        temperature,
      }

      // 5. 执行 stream + 收集 + 超时控制
      //    隔离关键点：直接调用 provider.stream，不经 AgentLoop / SessionStore
      //    Stream.runCollect 返回 Chunk，需转为 ReadonlyArray
      const events: ReadonlyArray<LLMEvent> = yield* provider
        .stream(request)
        .pipe(
          Stream.runCollect,
          Effect.map((chunk) => Array.from(chunk) as ReadonlyArray<LLMEvent>),
          Effect.mapError(
            (e: LLMError) =>
              new SideQueryError({
                message: `LLM 调用失败: ${
                  e instanceof Error ? e.message : String(e)
                }`,
                purpose: input.purpose,
                cause: e,
              }),
          ),
          Effect.timeoutFail({
            duration: Duration.millis(timeoutMs),
            onTimeout: () =>
              new SideQueryError({
                message: `SideQuery 超时 (${timeoutMs}ms, purpose=${input.purpose})`,
                purpose: input.purpose,
              }),
          }),
        )

      // 6. 累积事件 → SideQueryResult
      const acc = accumulateSideQueryEvents(events)
      return {
        text: acc.text,
        usage: {
          inputTokens: acc.inputTokens,
          outputTokens: acc.outputTokens,
        },
      }
    }),
})

// ============================================================================
// 内置用途 helper builders
// ============================================================================

/**
 * 构造 permission_explainer 输入。
 *
 * @param toolName 工具名（如 "bash" / "write_file"）
 * @param params 工具参数
 * @returns SideQueryInput（purpose="permission_explainer"）
 */
export function permissionExplainerInput(
  toolName: string,
  params: Readonly<Record<string, unknown>>,
  opts?: { readonly model?: string; readonly maxTokens?: number },
): SideQueryInput {
  return {
    purpose: "permission_explainer",
    prompt: `Tool: ${toolName}\nParameters: ${JSON.stringify(params, null, 2)}\n\nExplain why this tool call requires user permission approval.`,
    model: opts?.model,
    maxTokens: opts?.maxTokens,
  }
}

/**
 * 构造 session_search 输入。
 *
 * 隔离说明：caller 负责在 sessionContent 中提供 session 历史片段，
 * sideQuery 本身不读取主 SessionStore（保持隔离性）。
 *
 * @param query 搜索查询
 * @param sessionContent session 历史（含消息 ID），由 caller 提供
 * @returns SideQueryInput（purpose="session_search"）
 */
export function sessionSearchInput(
  query: string,
  sessionContent: string,
  opts?: { readonly model?: string; readonly maxTokens?: number },
): SideQueryInput {
  return {
    purpose: "session_search",
    prompt: `Search query: ${query}\n\nSession content (with message IDs):\n${sessionContent}\n\nReturn the IDs of messages most relevant to the search query.`,
    model: opts?.model,
    maxTokens: opts?.maxTokens,
  }
}

/**
 * 构造 model_validation 输入。
 *
 * @param model 待验证的模型名
 * @param capability 能力名（toolCall / vision / reasoning / streaming / promptCache）
 * @returns SideQueryInput（purpose="model_validation"，model 字段设为待验证模型）
 */
export function modelValidationInput(
  model: string,
  capability: string,
  opts?: { readonly maxTokens?: number },
): SideQueryInput {
  return {
    purpose: "model_validation",
    prompt: `Model: ${model}\nCapability: ${capability}\n\nDoes this model support the specified capability? Respond with "true" or "false" followed by " - " and a brief reason.`,
    model,
    maxTokens: opts?.maxTokens,
  }
}
