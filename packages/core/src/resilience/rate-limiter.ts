// @codepilot/core — 韧性原语: Rate Limiter Effect Layer
// 对应 Python: aiolimiter AsyncLimiter（自研 Effect Layer 实现，ARCH-007）
//
// 设计要点:
// - 令牌桶 / 滑动窗口算法（与 Python aiolimiter AsyncLimiter(max_rate, time_period) 等价）
// - 默认配置 (10, 60): 10 个令牌 / 60 秒补充（对应 Python AsyncLimiter(10, 60)）
// - acquire 在令牌耗尽时阻塞等待，直到下一个令牌可用
// - 通过 Context.Tag + Layer.effect 暴露为 Effect service
// - 时间戳保存在 Ref（不可变数组）

import { Schema } from "@effect/schema"
import { Context, Duration, Effect, Layer, Ref } from "effect"

// ============================================================================
// 配置
// ============================================================================

export interface RateLimiterOptions {
  /** 窗口内允许的最大调用次数（对应 Python AsyncLimiter max_rate） */
  readonly count: number
  /** 窗口长度毫秒（对应 Python AsyncLimiter time_period * 1000） */
  readonly periodMs: number
  /**
   * 时间源（默认 Date.now）；测试时可注入虚拟时钟。
   * 返回当前毫秒时间戳。
   */
  readonly now?: () => number
  /**
   * 睡眠函数（默认 Effect.sleep）；测试时可注入虚拟调度。
   * 用于在令牌耗尽时等待至最早时间戳过期。
   */
  readonly sleep?: (ms: number) => Effect.Effect<void>
}

// ============================================================================
// 错误类型
// ============================================================================

export class RateLimiterError extends Schema.TaggedError<RateLimiterError>()(
  "RateLimiterError",
  { message: Schema.String },
) {}

// ============================================================================
// Service 接口
// ============================================================================

export interface RateLimiterService {
  readonly options: Pick<RateLimiterOptions, "count" | "periodMs">
  /** 获取一个令牌（必要时等待至有令牌可用） */
  readonly acquire: Effect.Effect<void>
  /** 当前窗口内已使用令牌数（用于可观测性 / 测试） */
  readonly getCount: Effect.Effect<number>
}

// ============================================================================
// Context.Tag
// ============================================================================

export class RateLimiter extends Context.Tag("CoreRateLimiter")<
  RateLimiter,
  RateLimiterService
>() {}

// ============================================================================
// 构造器
// ============================================================================

/**
 * 创建一个令牌桶限流器 Service 实例（自研 Effect Layer）。
 *
 * 算法（滑动窗口）:
 * - 维护一个时间戳数组，每个时间戳表示一次调用
 * - acquire 时:
 *   1. 清除早于 (now - periodMs) 的时间戳
 *   2. 若剩余令牌数 < count: 记录当前时间戳，返回成功
 *   3. 否则等待至最早时间戳过期（waitMs = periodMs - (now - earliest) + 1），重新尝试
 *
 * 与 Python aiolimiter AsyncLimiter(10, 60) 等价:
 * - count=10, periodMs=60_000
 * - 60 秒窗口内最多 10 次调用
 */
export function makeRateLimiter(
  options: RateLimiterOptions,
): Effect.Effect<RateLimiterService, never, never> {
  if (options.count <= 0) {
    // 与 Python 一致: 构造时校验参数；此处通过运行时 Error 抛出（构造期错误）
    throw new RangeError(`RateLimiter count 必须 > 0，得到 ${options.count}`)
  }
  if (options.periodMs <= 0) {
    throw new RangeError(`RateLimiter periodMs 必须 > 0，得到 ${options.periodMs}`)
  }
  const now = options.now ?? (() => Date.now())
  const sleep = options.sleep ?? ((ms: number) => Effect.sleep(Duration.millis(ms)))

  return Effect.gen(function* () {
    const timestamps = yield* Ref.make<ReadonlyArray<number>>([])

    const tryAcquire = Effect.gen(function* () {
      const t = now()
      const windowStart = t - options.periodMs

      // 清除过期时间戳，记录当前窗口内的有效调用数
      const validCount = yield* Ref.modify(timestamps, (arr) => {
        const valid = arr.filter((ts) => ts > windowStart)
        return [valid.length, valid] as const
      })

      if (validCount < options.count) {
        yield* Ref.update(timestamps, (arr) => [...arr, t])
        return true as const
      }

      // 令牌耗尽: 计算需要等待的时间
      const current = yield* Ref.get(timestamps)
      const earliest = current[0] ?? t
      const waitMs = options.periodMs - (t - earliest) + 1
      if (waitMs > 0) {
        yield* sleep(waitMs)
      }
      return false as const
    })

    const acquire = Effect.gen(function* () {
      let acquired = false
      // 循环尝试直到成功（sleep 后重新检查时间戳，可能此时已被其他 fiber 占用）
      while (!acquired) {
        acquired = yield* tryAcquire
      }
    })

    const getCount = Effect.gen(function* () {
      const t = now()
      const windowStart = t - options.periodMs
      const arr = yield* Ref.get(timestamps)
      return arr.filter((ts) => ts > windowStart).length
    })

    return {
      options: { count: options.count, periodMs: options.periodMs },
      acquire,
      getCount,
    } satisfies RateLimiterService
  })
}

// ============================================================================
// 包装 Effect: acquire -> run
// ============================================================================

export function withRateLimiter<A, E, R>(
  self: Effect.Effect<A, E, R>,
  limiter: RateLimiterService,
): Effect.Effect<A, E, R> {
  return Effect.gen(function* () {
    yield* limiter.acquire
    return yield* self
  })
}

/**
 * 便捷函数: 用一次性 limiter 包装 Effect。
 * 注意：每次调用 rateLimit 都会创建新的 limiter，不共享状态。
 * 跨多次调用共享状态请使用 makeRateLimiter + withRateLimiter。
 */
export function rateLimit<A, E, R>(
  self: Effect.Effect<A, E, R>,
  options: RateLimiterOptions,
): Effect.Effect<A, E, R> {
  const ref = { current: null as RateLimiterService | null }
  return Effect.gen(function* () {
    if (!ref.current) {
      ref.current = yield* makeRateLimiter(options)
    }
    return yield* withRateLimiter(self, ref.current)
  })
}

// ============================================================================
// Layer
// ============================================================================

export function rateLimiterLayer(options: RateLimiterOptions) {
  return Layer.effect(RateLimiter, makeRateLimiter(options))
}
