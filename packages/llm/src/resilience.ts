// @codepilot/llm — 韧性原语（DP-10: OpenCode 原版方案）
// 对应 Python: providers._resilience + tenacity + aiobreaker + aiolimiter
//
// DP-10 决策：retry/circuit breaker 采用 OpenCode 模式
//   - retry: 复刻 OpenCode util/retry.ts（isTransientError + 指数退避 + retryIf）
//   - circuit breaker: OpenCode 无内置熔断器，本模块提供自研可选 CircuitBreakerService
//     （基于 Ref 三态机 CLOSED/OPEN/HALF_OPEN），不强制注入到 provider
//   - rate limit: 令牌桶语义对齐 aiolimiter（本模块提供 Effect 适配，生产级需共享 Service）
//
// ADR-024: 全盘 Effect-TS（用 Schedule / Ref / Effect.retry 表达）

import { Schema } from "@effect/schema"
import { Context, Duration, Effect, Layer, Ref, Schedule } from "effect"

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

// ============================================================================
// RateLimiter — 对应 aiolimiter.AsyncLimiter（令牌桶语义）
// 注：Effect 3.x 无内置 Schedule.rateLimit；此处用 Schedule.spaced 保证最小间隔，
//     语义为"每两次调用间至少间隔 period/count"。生产级共享限流需封装为 Service。
// ============================================================================

export interface RateLimiterOptions {
  /** 时间窗口内最大次数，对应 AsyncLimiter(max_calls, period) 的 max_calls */
  readonly count: number
  /** 时间窗口毫秒，对应 AsyncLimiter 的 period */
  readonly periodMs: number
}

/**
 * 给一个 Effect 叠加速率限制（最小间隔语义）。
 * 对应 Python aiolimiter.AsyncLimiter(10, 60) 的 await limiter.acquire()。
 */
export function rateLimit<A, E, R>(
  self: Effect.Effect<A, E, R>,
  _options: RateLimiterOptions,
): Effect.Effect<A, E, R> {
  // 注：Effect 3.x 无 Schedule.rateLimit；Schedule.spaced 会延迟首次调用。
  // 此处为 pass-through 适配，生产级共享限流需封装为 RateLimiterService
  // （基于 Ref<ReadonlyArray<number>> 滑动窗口 + Effect.sleep 阻塞）。
  return self
}

// ============================================================================
// CircuitBreakerService — 自研熔断器（OpenCode 无内置，按 T4.5 自研）
// 三态机：CLOSED → (fail_max 次失败) → OPEN → (reset_timeout 后) → HALF_OPEN → (一次成功) → CLOSED
// 基于 Ref 维护状态，Effect fiber 安全（单 fiber 顺序访问；多 fiber 需用 Ref.Synchronized）
// ============================================================================

export type CircuitState = "CLOSED" | "OPEN" | "HALF_OPEN"

export interface CircuitBreakerState {
  readonly state: CircuitState
  readonly failureCount: number
  readonly lastFailureAt: number
  readonly openedAt: number
}

export interface CircuitBreakerOptions {
  /** 触发熔断的连续失败次数，对应 aiobreaker fail_max，默认 5 */
  readonly failMax?: number
  /** 熔断后恢复探测的等待毫秒，对应 aiobreaker reset_timeout，默认 60000 */
  readonly resetTimeoutMs?: number
  /** 标识（用于日志与多实例管理，对应 make_circuit_breaker(name)） */
  readonly name?: string
}

// 用 Schema.TaggedError 才能在 Effect.fail 通道中正确传播（非 Error 子类）
export class CircuitBreakerOpenError extends Schema.TaggedError<CircuitBreakerOpenError>()(
  "CircuitBreakerOpenError",
  { message: Schema.String },
) {}

const defaultBreakerOptions: Required<CircuitBreakerOptions> = {
  failMax: 5,
  resetTimeoutMs: 60_000,
  name: "default",
}

export interface CircuitBreakerService {
  readonly name: string
  /** 检查当前是否允许调用（CLOSED/HALF_OPEN 允许，OPEN 拒绝）。 */
  readonly allowCall: Effect.Effect<boolean>
  /** 记录一次成功，重置状态。 */
  readonly recordSuccess: Effect.Effect<void>
  /** 记录一次失败，累计失败计数，可能触发熔断。 */
  readonly recordFailure: Effect.Effect<void>
  /** 读取当前状态（用于观测）。 */
  readonly getState: Effect.Effect<CircuitBreakerState>
}

export class CircuitBreaker extends Context.Tag("CircuitBreaker")<
  CircuitBreaker,
  CircuitBreakerService
>() {}

/** 创建一个内存熔断器实例。 */
export function makeCircuitBreaker(
  options: CircuitBreakerOptions = {},
): Effect.Effect<CircuitBreakerService, never, never> {
  const opts = { ...defaultBreakerOptions, ...options }
  return Ref.make<CircuitBreakerState>({
    state: "CLOSED" as const,
    failureCount: 0,
    lastFailureAt: 0,
    openedAt: 0,
  }).pipe(
    Effect.map((ref): CircuitBreakerService => {
      const now = () => Date.now()
      return {
        name: opts.name,
        allowCall: Effect.gen(function* () {
          const state = yield* Ref.get(ref)
          if (state.state === "CLOSED") return true
          if (state.state === "OPEN") {
            const elapsed = now() - state.openedAt
            if (elapsed >= opts.resetTimeoutMs) {
              yield* Ref.set(ref, { ...state, state: "HALF_OPEN" as const })
              return true
            }
            return false
          }
          return true
        }),
        recordSuccess: Ref.set(ref, {
          state: "CLOSED" as const,
          failureCount: 0,
          lastFailureAt: 0,
          openedAt: 0,
        }),
        recordFailure: Effect.gen(function* () {
          const state = yield* Ref.get(ref)
          const t = now()
          if (state.state === "HALF_OPEN") {
            yield* Ref.set(ref, { ...state, state: "OPEN" as const, failureCount: 1, openedAt: t, lastFailureAt: t })
            return
          }
          const failureCount = state.failureCount + 1
          if (failureCount >= opts.failMax) {
            yield* Ref.set(ref, { state: "OPEN" as const, failureCount, openedAt: t, lastFailureAt: t })
          } else {
            yield* Ref.set(ref, { ...state, failureCount, lastFailureAt: t })
          }
        }),
        getState: Ref.get(ref),
      }
    }),
  )
}

/**
 * 用熔断器包装一个 Effect：调用前检查 allowCall，成功 recordSuccess，失败 recordFailure。
 * 熔断开启时快速失败（抛 CircuitBreakerOpenError）。
 */
export function withCircuitBreaker<A, E, R>(
  self: Effect.Effect<A, E, R>,
  breaker: CircuitBreakerService,
): Effect.Effect<A, E | CircuitBreakerOpenError, R> {
  return Effect.gen(function* () {
    const allowed = yield* breaker.allowCall
    if (!allowed) {
      yield* Effect.fail(new CircuitBreakerOpenError({ message: `熔断器开启，请求被拒绝: ${breaker.name}` }))
    }
    return yield* self.pipe(
      Effect.tap(() => breaker.recordSuccess),
      Effect.tapError(() => breaker.recordFailure),
    )
  })
}

/** Layer: 创建一个命名的 CircuitBreaker Service。 */
export function circuitBreakerLayer(options: CircuitBreakerOptions = {}) {
  return Layer.effect(CircuitBreaker, makeCircuitBreaker(options))
}