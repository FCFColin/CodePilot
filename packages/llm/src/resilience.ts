// @codepilot/llm — Retry 原语
// 对应 Python: tenacity
//
// ADR-024: 全盘 Effect-TS（用 Schedule / Ref / Effect.retry 表达）

import { Duration, Effect, Schedule } from "effect"

// Re-export 限流器与熔断器（测试与外部消费者期望从 resilience 模块导入）
export {
  makeRateLimiter,
  withRateLimiter,
  rateLimit,
  rateLimiterLayer,
  RateLimiter,
  RateLimiterError,
  type RateLimiterService,
  type RateLimiterOptions,
} from "./rate-limiter"
export {
  makeCircuitBreaker,
  withCircuitBreaker,
  circuitBreakerLayer,
  CircuitBreaker,
  CircuitBreakerOpenError,
  type CircuitBreakerService,
  type CircuitBreakerOptions,
  type CircuitBreakerState,
  type CircuitState,
} from "./circuit-breaker"

// ============================================================================
// 瞬时错误检测（对应 OpenCode util/retry.ts 的 TRANSIENT_MESSAGES）
// ============================================================================

const TRANSIENT_MESSAGES = [
  "load failed",
  "network connection was lost",
  "network request failed",
  "failed to fetch",
  "econnreset",
  "econnrefused",
  "etimedout",
  "socket hang up",
] as const

/** 判断错误是否为瞬时错误（可重试）。 */
export function isTransientError(error: unknown): boolean {
  if (!error) return false
  const message = String(error instanceof Error ? error.message : error).toLowerCase()
  return TRANSIENT_MESSAGES.some((m) => message.includes(m))
}

// ============================================================================
// RetryOptions — 对应 OpenCode RetryOptions
// ============================================================================

export interface RetryOptions {
  /** 最大尝试次数（含首次），默认 3 */
  readonly attempts?: number
  /** 初始延迟毫秒，默认 500 */
  readonly delay?: number
  /** 退避因子，默认 2 */
  readonly factor?: number
  /** 最大延迟毫秒，默认 10000 */
  readonly maxDelay?: number
  /** 重试谓词，默认 isTransientError */
  readonly retryIf?: (error: unknown) => boolean
}

const defaultRetryOptions: Required<RetryOptions> = {
  attempts: 3,
  delay: 500,
  factor: 2,
  maxDelay: 10000,
  retryIf: isTransientError,
}

/**
 * 用指数退避策略重试一个 Effect。
 * 对应 OpenCode retry() 的 Effect 等价实现（声明式，而非命令式 for 循环）。
 */
export function retryEffect<A, E, R>(
  self: Effect.Effect<A, E, R>,
  options: RetryOptions = {},
): Effect.Effect<A, E, R> {
  const opts = { ...defaultRetryOptions, ...options }
  const schedule = Schedule.exponential(Duration.millis(opts.delay), opts.factor).pipe(
    Schedule.upTo(Duration.millis(opts.maxDelay)),
    Schedule.compose(Schedule.recurs(opts.attempts - 1)),
  )
  return self.pipe(
    Effect.retry({
      schedule,
      while: (err) => opts.retryIf(err),
    }),
  )
}

/**
 * 兼容 OpenCode retry() 命令式签名的 Promise 适配（用于桥接非 Effect 代码）。
 * 语义与 OpenCode util/retry.ts 完全一致。
 */
export async function retry<T>(fn: () => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const { attempts = 3, delay = 500, factor = 2, maxDelay = 10000, retryIf = isTransientError } = options
  let lastError: unknown
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await fn()
    } catch (error) {
      lastError = error
      if (attempt === attempts - 1 || !retryIf(error)) throw error
      const wait = Math.min(delay * Math.pow(factor, attempt), maxDelay)
      await new Promise((resolve) => setTimeout(resolve, wait))
    }
  }
  throw lastError
}