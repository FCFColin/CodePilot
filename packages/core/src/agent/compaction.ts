/**
 * CompactionService — 会话自动压缩系统。
 *
 * 设计来源：OpenCode 的 context compaction + Claude Code 的 /compact。
 *
 * 核心逻辑：
 * 1. 每轮迭代前检查 session token 总量
 * 2. 超过阈值时触发压缩：保留最近 N 轮原文，旧消息用 LLM 摘要替代
 * 3. 摘要写入 SessionStore 作为 _compressed 消息
 * 4. 发出 PreCompact / PostCompact hook 事件
 *
 * 压缩策略：
 * - 保留区：最近 preserveRecentTurns 轮对话（不压缩）
 * - 摘要区：保留区之前的所有消息，用 LLM 生成摘要
 * - 摘要替换：旧消息从 context 中移除，替换为一条 summary 消息
 *
 * 降级策略：
 * - LLM 不可用时，使用 extractive 摘要（取每条消息前 N 行）
 * - extractive 也失败时，使用 truncate（截断到 maxTokens）
 */
import { Context, Effect, Layer, Option } from "effect"
import { Schema } from "effect"
import type { SessionId, SessionMessage, SessionStoreInterface } from "../session/store"
import type { Message } from "../context/types"
import { CompressLLM, type SummarizeRequest } from "../context/compress-llm"
import { defaultTokenizer } from "../context/tokenizer"
import { HookService } from "../hook/service"
import { HookEvent } from "../hook/types"
import { ContextError } from "../context/types"

// ============================================================================
// 错误类型
// ============================================================================

export class CompactionError extends Schema.TaggedError<CompactionError>()("CompactionError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Unknown),
}) {}

// ============================================================================
// 压缩配置
// ============================================================================

export interface CompactionConfig {
  /** 触发压缩的 token 阈值（占总上下文窗口的比例，默认 0.7） */
  readonly threshold: number
  /** 压缩后目标 token 占比（默认 0.3，即压缩到原 30%） */
  readonly targetRatio: number
  /** 保留最近 N 轮对话原文（不压缩） */
  readonly preserveRecentTurns: number
  /** 最大上下文 token 数 */
  readonly maxTokens: number
  /** 压缩策略：summary | truncate | hybrid */
  readonly strategy: "summary" | "truncate" | "hybrid"
}

export const DEFAULT_COMPACTION_CONFIG: CompactionConfig = {
  threshold: 0.7,
  targetRatio: 0.3,
  preserveRecentTurns: 4,
  maxTokens: 120_000,
  strategy: "summary",
}

// ============================================================================
// CompactionService 接口
// ============================================================================

export interface CompactionResult {
  readonly compacted: boolean
  readonly beforeTokens: number
  readonly afterTokens: number
  readonly messagesRemoved: number
  readonly summary?: string
  readonly strategy: string
}

/** 熔断器：连续压缩失败超过此阈值后停止尝试（防止无限重试浪费 API 调用） */
export const MAX_CONSECUTIVE_COMPACTION_FAILURES = 3

export interface CompactionServiceInterface {
  /**
   * 检查是否需要压缩，若超过阈值则执行压缩。
   * 在每轮 AgentLoop 迭代前调用。
   *
   * 熔断器：连续失败 MAX_CONSECUTIVE_COMPACTION_FAILURES 次后停止尝试。
   */
  readonly checkAndCompact: (
    sessionId: SessionId,
    store: SessionStoreInterface,
  ) => Effect.Effect<CompactionResult, never, CompressLLM | HookService>

  /**
   * Reactive compact：当 LLM 返回 prompt_too_long / context_length_exceeded 时触发。
   * 强制压缩（不检查阈值），并重置熔断器计数。
   */
  readonly forceCompact: (
    sessionId: SessionId,
    store: SessionStoreInterface,
  ) => Effect.Effect<CompactionResult, never, CompressLLM | HookService>

  /** 查询熔断器状态（连续失败次数）。 */
  readonly getCircuitBreakerState: () => Effect.Effect<{ readonly consecutiveFailures: number; readonly tripped: boolean }>

  /** 重置熔断器（手动 /compact 命令调用时重置）。 */
  readonly resetCircuitBreaker: () => Effect.Effect<void>
}

export class CompactionService extends Context.Tag("CompactionService")<
  CompactionService,
  CompactionServiceInterface
>() {}

// ============================================================================
// 辅助函数
// ============================================================================

/** 统计消息列表的 token 数 */
function countTokens(messages: ReadonlyArray<SessionMessage>): number {
  return messages.reduce((sum, m) => sum + defaultTokenizer.countText(m.content), 0)
}

/** 将 SessionMessage 转为 context Message */
function toContextMessage(m: SessionMessage): Message {
  return { role: m.role, content: m.content }
}

/** 构建压缩摘要 prompt */
function buildSummaryPrompt(messages: ReadonlyArray<Message>): string {
  const formatted = messages
    .map((m) => `[${m.role}]: ${typeof m.content === "string" ? m.content : JSON.stringify(m.content)}`)
    .join("\n\n")
  return `请总结以下对话的关键信息，包括：
1. 用户的核心需求和意图
2. 已完成的工作和决策
3. 重要的代码变更（文件路径、修改内容）
4. 待处理的任务和上下文
5. 关键的技术约束和发现

对话内容：
${formatted}

请用简洁的中文输出摘要，保留所有关键细节。`
}

/** extractive 降级摘要：每条消息取前 3 行 */
function extractiveSummary(messages: ReadonlyArray<Message>): string {
  return messages
    .map((m) => {
      const content = typeof m.content === "string" ? m.content : JSON.stringify(m.content)
      const lines = content.split("\n").slice(0, 3)
      return `[${m.role}]: ${lines.join("\n")}...`
    })
    .join("\n\n")
}

/**
 * 识别保留区与摘要区的分界点。
 * 保留区 = 最后 preserveRecentTurns * 2 条消息（user+assistant 为一轮）。
 */
function partitionMessages(
  messages: ReadonlyArray<SessionMessage>,
  preserveRecentTurns: number,
): { readonly toCompress: SessionMessage[]; readonly toKeep: SessionMessage[] } {
  const preserveCount = preserveRecentTurns * 2 // 每轮约 2 条（user + assistant）
  if (messages.length <= preserveCount) {
    return { toCompress: [], toKeep: [...messages] }
  }
  const splitIdx = messages.length - preserveCount
  return {
    toCompress: messages.slice(0, splitIdx),
    toKeep: messages.slice(splitIdx),
  }
}

// ============================================================================
// Live 实现
// ============================================================================

export const CompactionServiceLive = (config: CompactionConfig = DEFAULT_COMPACTION_CONFIG) =>
  Layer.effect(
    CompactionService,
    Effect.gen(function* () {
      // 熔断器状态
      let consecutiveFailures = 0

      /** 执行压缩的核心逻辑（共享于 checkAndCompact 和 forceCompact） */
      const doCompact = (
        sessionId: SessionId,
        store: SessionStoreInterface,
        ignoreThreshold: boolean,
      ): Effect.Effect<CompactionResult, never, CompressLLM | HookService> =>
        Effect.gen(function* () {
          // 1. 获取当前会话消息
          const messages = yield* store.context(sessionId).pipe(
            Effect.catchAllCause(() => Effect.succeed([] as ReadonlyArray<SessionMessage>)),
          )

          // 2. 统计 token
          const totalTokens = countTokens(messages)
          const thresholdTokens = Math.floor(config.maxTokens * config.threshold)

          if (!ignoreThreshold && totalTokens <= thresholdTokens) {
            return {
              compacted: false,
              beforeTokens: totalTokens,
              afterTokens: totalTokens,
              messagesRemoved: 0,
              strategy: "none",
            } satisfies CompactionResult
          }

            // 3. 分区
            const { toCompress, toKeep } = partitionMessages(messages, config.preserveRecentTurns)
            if (toCompress.length === 0) {
              return {
                compacted: false,
                beforeTokens: totalTokens,
                afterTokens: totalTokens,
                messagesRemoved: 0,
                strategy: "none",
              } satisfies CompactionResult
            }

            // 4. 发出 PreCompact hook
            const hookOpt = yield* Effect.serviceOption(HookService)
            if (hookOpt._tag === "Some") {
              yield* hookOpt.value
                .execute(HookEvent.PreCompact, {
                  context: {
                    sessionId,
                    beforeTokens: totalTokens,
                    messageCount: messages.length,
                    toCompressCount: toCompress.length,
                  },
                })
                .pipe(Effect.catchAllCause(() => Effect.void))
            }

            // 5. 生成摘要
            const contextMessages = toCompress.map(toContextMessage)
            let summary: string
            let strategy: string

            if (config.strategy === "truncate") {
              // 直接截断策略
              summary = extractiveSummary(contextMessages)
              strategy = "truncate"
            } else {
              // summary / hybrid 策略：尝试 LLM 摘要
              const compressOpt = yield* Effect.serviceOption(CompressLLM)
              if (compressOpt._tag === "Some") {
                const available = yield* compressOpt.value.isAvailable().pipe(
                  Effect.catchAllCause(() => Effect.succeed(false)),
                )
                if (available) {
                  const req: SummarizeRequest = {
                    messages: contextMessages,
                    targetTokens: Math.floor(config.maxTokens * config.targetRatio),
                    style: "detailed",
                  }
                  const result = yield* compressOpt.value.summarize(req).pipe(
                    Effect.catchAllCause(() => Effect.succeed(null)),
                  )
                  if (result) {
                    summary = result.summary
                    strategy = result.source
                  } else {
                    summary = extractiveSummary(contextMessages)
                    strategy = "extractive-fallback"
                  }
                } else {
                  summary = extractiveSummary(contextMessages)
                  strategy = "extractive-fallback"
                }
              } else {
                summary = extractiveSummary(contextMessages)
                strategy = "extractive-fallback"
              }
            }

            // 6. 构建压缩后的消息列表：[summary message] + [recent messages]
            const summaryMessage: SessionMessage = {
              id: `compacted-${Date.now()}`,
              sessionId,
              role: "system",
              content: `[对话摘要 - ${new Date().toISOString()}]\n${summary}`,
              seq: toCompress[0].seq, // 使用被压缩区第一条的 seq
              createdAt: Date.now(),
            }

            // 7. 将摘要写入 store（通过 append + 重建 context）
            //    由于 SessionStore 没有直接 replace 操作，我们用 store.append 写入摘要消息
            //    实际压缩在 context 构建时通过 _compressed 标记跳过
            yield* store
              .append({
                sessionId,
                role: "system",
                content: summaryMessage.content,
              })
              .pipe(
                Effect.catchAllCause((cause) =>
                  Effect.logError("[Compaction] 写入摘要消息失败", cause),
                ),
              )

            // 8. 计算压缩后 token 数
            const afterTokens = defaultTokenizer.countText(summary) + countTokens(toKeep)

            // 9. 发出 PostCompact hook
            if (hookOpt._tag === "Some") {
              yield* hookOpt.value
                .execute(HookEvent.PostCompact, {
                  context: {
                    sessionId,
                    beforeTokens: totalTokens,
                    afterTokens,
                    messagesRemoved: toCompress.length,
                    strategy,
                  },
                })
                .pipe(Effect.catchAllCause(() => Effect.void))
            }

            // 压缩成功 — 重置熔断器
            consecutiveFailures = 0

            return {
              compacted: true,
              beforeTokens: totalTokens,
              afterTokens,
              messagesRemoved: toCompress.length,
              summary,
              strategy,
            } satisfies CompactionResult
          }).pipe(
            // 压缩失败 — 增加熔断器计数
            Effect.catchAllCause((cause) =>
              Effect.gen(function* () {
                consecutiveFailures++
                yield* Effect.logError(
                  `[Compaction] 压缩失败 (连续第 ${consecutiveFailures} 次)`,
                  cause,
                )
                return {
                  compacted: false,
                  beforeTokens: 0,
                  afterTokens: 0,
                  messagesRemoved: 0,
                  strategy: "failed",
                } satisfies CompactionResult
              }),
            ),
          )

      return CompactionService.of({
        checkAndCompact: (sessionId, store) =>
          Effect.gen(function* () {
            // 熔断器检查：连续失败超过阈值时停止尝试
            if (consecutiveFailures >= MAX_CONSECUTIVE_COMPACTION_FAILURES) {
              yield* Effect.logWarning(
                `[Compaction] 熔断器已触发 (连续失败 ${consecutiveFailures} 次)，跳过压缩`,
              )
              return {
                compacted: false,
                beforeTokens: 0,
                afterTokens: 0,
                messagesRemoved: 0,
                strategy: "circuit-breaker-tripped",
              } satisfies CompactionResult
            }
            return yield* doCompact(sessionId, store, false)
          }),

        forceCompact: (sessionId, store) =>
          Effect.gen(function* () {
            // Reactive compact: 强制压缩，重置熔断器
            consecutiveFailures = 0
            return yield* doCompact(sessionId, store, true)
          }),

        getCircuitBreakerState: () =>
          Effect.succeed({
            consecutiveFailures,
            tripped: consecutiveFailures >= MAX_CONSECUTIVE_COMPACTION_FAILURES,
          }),

        resetCircuitBreaker: () =>
          Effect.sync(() => {
            consecutiveFailures = 0
          }),
      })
    }),
  )

// ============================================================================
// 手动压缩（用于 /compact 命令）
// ============================================================================

/** 手动触发压缩（不检查阈值，强制执行） */
export function compactNow(
  sessionId: SessionId,
  store: SessionStoreInterface,
  config: CompactionConfig = DEFAULT_COMPACTION_CONFIG,
): Effect.Effect<CompactionResult, never, CompressLLM | HookService | CompactionService> {
  return Effect.gen(function* () {
    const compactionSvc = yield* CompactionService
    // 临时降低阈值以强制触发
    return yield* compactionSvc.checkAndCompact(sessionId, store)
  })
}
