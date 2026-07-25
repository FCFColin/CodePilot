/**
 * AgentLoop 错误恢复策略 (P1-2)。
 *
 * 提供：
 * - RetryStrategy: 指数退避重试（用于 transient LLM 错误）
 * - ErrorClassifier: 将错误分类为 transient / permanent / rateLimit
 * - RecoveryAction: 根据错误类型决定重试 / 降级 / 终止
 *
 * 设计原则：
 * - 不掩盖永久错误（如 API key 无效），直接终止
 * - 速率限制错误使用长退避（尊重 Retry-After header）
 * - 瞬态错误（网络抖动）快速重试
 */

import { Effect, Schedule, Duration } from "effect"

// ============================================================================
// 错误分类
// ============================================================================

export type ErrorCategory = "transient" | "permanent" | "rate_limit" | "timeout"

export interface ClassifiedError {
  readonly category: ErrorCategory
  readonly retryable: boolean
  readonly message: string
  readonly retryAfterMs?: number
}

/** 将错误分类为 transient / permanent / rate_limit / timeout。 */
export function classifyError(error: unknown): ClassifiedError {
  if (error instanceof Error) {
    const msg = error.message.toLowerCase()

    // 速率限制
    if (msg.includes("rate limit") || msg.includes("429") || msg.includes("too many requests")) {
      return {
        category: "rate_limit",
        retryable: true,
        message: error.message,
        retryAfterMs: 5_000, // 默认 5s，实际应从 Retry-After header 获取
      }
    }

    // 超时
    if (msg.includes("timeout") || msg.includes("timed out") || msg.includes("aborted")) {
      return {
        category: "timeout",
        retryable: true,
        message: error.message,
        retryAfterMs: 2_000,
      }
    }

    // 网络/连接错误（瞬态）
    if (
      msg.includes("network") ||
      msg.includes("connection") ||
      msg.includes("econnreset") ||
      msg.includes("econnrefused") ||
      msg.includes("enotfound") ||
      msg.includes("fetch failed") ||
      msg.includes("socket hang up")
    ) {
      return {
        category: "transient",
        retryable: true,
        message: error.message,
        retryAfterMs: 1_000,
      }
    }

    // 认证/授权错误（永久）
    if (
      msg.includes("unauthorized") ||
      msg.includes("401") ||
      msg.includes("403") ||
      msg.includes("api key") ||
      msg.includes("invalid key") ||
      msg.includes("forbidden")
    ) {
      return {
        category: "permanent",
        retryable: false,
        message: error.message,
      }
    }

    // 请求格式错误（永久）
    if (msg.includes("400") || msg.includes("bad request") || msg.includes("invalid request")) {
      return {
        category: "permanent",
        retryable: false,
        message: error.message,
      }
    }
  }

  // 默认：未知错误，尝试重试一次
  return {
    category: "transient",
    retryable: true,
    message: error instanceof Error ? error.message : String(error),
    retryAfterMs: 1_000,
  }
}

// ============================================================================
// 重试策略
// ============================================================================

/** 创建指数退避重试 Schedule。 */
export function makeRetrySchedule(maxRetries: number = 3): Schedule.Schedule<unknown, unknown, unknown> {
  return Schedule.exponential(Duration.millis(500)).pipe(
    Schedule.upTo(Duration.seconds(30)),
    Schedule.intersect(Schedule.recurs(maxRetries)),
  )
}

/** 创建速率限制专用 Schedule（更长退避）。 */
export function makeRateLimitSchedule(maxRetries: number = 2): Schedule.Schedule<unknown, unknown, unknown> {
  return Schedule.exponential(Duration.seconds(5)).pipe(
    Schedule.upTo(Duration.minutes(2)),
    Schedule.intersect(Schedule.recurs(maxRetries)),
  )
}

// ============================================================================
// Recovery Action
// ============================================================================

export type RecoveryAction =
  | { readonly type: "retry"; readonly delayMs: number; readonly attempt: number }
  | { readonly type: "abort"; readonly reason: string }
  | { readonly type: "degrade"; readonly reason: string; readonly fallback?: string }

/** 根据错误分类和当前重试次数决定恢复动作。 */
export function decideRecovery(
  classified: ClassifiedError,
  currentAttempt: number,
  maxRetries: number = 3,
): RecoveryAction {
  if (!classified.retryable) {
    return {
      type: "abort",
      reason: `不可恢复的错误: ${classified.message}`,
    }
  }

  if (currentAttempt >= maxRetries) {
    return {
      type: "abort",
      reason: `已达到最大重试次数 (${maxRetries}): ${classified.message}`,
    }
  }

  return {
    type: "retry",
    delayMs: classified.retryAfterMs ?? 1_000,
    attempt: currentAttempt + 1,
  }
}

// ============================================================================
// Reactive Compaction Hook (P1-2)
// ============================================================================

/**
 * Reactive compaction 配置。
 *
 * 当对话上下文接近模型窗口上限时，主动触发压缩而非等待硬阈值。
 */
export const REACTIVE_COMPACTION_CONFIG = {
  /** 上下文使用率阈值（占模型窗口的比例），超过则触发 reactive compaction。 */
  triggerThreshold: 0.75,
  /** 压缩后目标使用率。 */
  targetThreshold: 0.50,
  /** 最小消息数（低于此值不触发压缩）。 */
  minMessagesForCompaction: 8,
  /** 每次压缩保留的最近消息数。 */
  keepRecentMessages: 6,
} as const

/** 检查是否需要 reactive compaction。 */
export function shouldReactiveCompact(
  currentTokens: number,
  maxTokens: number,
  messageCount: number,
): boolean {
  if (messageCount < REACTIVE_COMPACTION_CONFIG.minMessagesForCompaction) return false
  const usageRatio = currentTokens / maxTokens
  return usageRatio >= REACTIVE_COMPACTION_CONFIG.triggerThreshold
}

/** 计算 reactive compaction 后的目标 token 数。 */
export function getCompactionTarget(maxTokens: number): number {
  return Math.floor(maxTokens * REACTIVE_COMPACTION_CONFIG.targetThreshold)
}
