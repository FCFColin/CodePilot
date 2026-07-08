// @codepilot/core — 韧性原语: Circuit Breaker Effect Layer
// 对应 Python: aiobreaker（自研 Effect Layer 实现，ARCH-007）
//
// 设计要点:
// - 状态机 CLOSED → OPEN → HALF_OPEN → CLOSED
// - 连续失败 N 次进入 OPEN（failMax）
// - 经过 T 时间进入 HALF_OPEN（resetTimeoutMs）
// - HALF_OPEN 探测成功 → CLOSED；探测失败 → OPEN
// - 通过 Context.Tag + Layer.effect 暴露为 Effect Service（与 @codepilot/llm 一致风格）
// - 状态保存在 Ref，避免可变全局

import { Schema } from "@effect/schema"
import { Context, Effect, Layer, Ref } from "effect"

// ============================================================================
// 状态类型
// ============================================================================

export type CircuitState = "CLOSED" | "OPEN" | "HALF_OPEN"

export interface CircuitBreakerState {
  readonly state: CircuitState
  readonly failureCount: number
  readonly lastFailureAt: number
  readonly openedAt: number
}

// ============================================================================
// 配置
// ============================================================================

export interface CircuitBreakerOptions {
  /** 连续失败多少次后进入 OPEN（默认 5，对应 Python AioBreaker fail_max=5） */
  readonly failMax?: number
  /** OPEN 状态保持多少毫秒后转为 HALF_OPEN（默认 60000ms = 60s） */
  readonly resetTimeoutMs?: number
  /** 熔断器名称（用于日志与错误消息） */
  readonly name?: string
  /**
   * 时间源（默认 Date.now）；测试时可注入虚拟时钟。
   * 返回当前毫秒时间戳。
   */
  readonly now?: () => number
  /**
   * 睡眠函数（默认 Effect.sleep）；测试时可注入虚拟调度。
   * 仅在 HALF_OPEN 探测失败后等待 resetTimeoutMs 才会用到。
   */
  readonly sleep?: (ms: number) => Effect.Effect<void>
}

const defaultBreakerOptions: Required<CircuitBreakerOptions> = {
  failMax: 5,
  resetTimeoutMs: 60_000,
  name: "default",
  now: () => Date.now(),
  sleep: (ms) => Effect.sleep(ms),
}

// ============================================================================
// 错误类型
// ============================================================================

export class CircuitBreakerOpenError extends Schema.TaggedError<CircuitBreakerOpenError>()(
  "CircuitBreakerOpenError",
  { message: Schema.String },
) {}

// ============================================================================
// Service 接口
// ============================================================================

export interface CircuitBreakerService {
  readonly name: string
  /** 是否允许调用（CLOSED=true, OPEN=未到 resetTimeout=false/到 resetTimeout 转 HALF_OPEN=true, HALF_OPEN=true） */
  readonly allowCall: Effect.Effect<boolean>
  /** 记录调用成功（HALF_OPEN → CLOSED，重置计数） */
  readonly recordSuccess: Effect.Effect<void>
  /** 记录调用失败（HALF_OPEN → OPEN，CLOSED 计数累加，达 failMax → OPEN） */
  readonly recordFailure: Effect.Effect<void>
  /** 读取当前状态（用于测试与可观测性） */
  readonly getState: Effect.Effect<CircuitBreakerState>
}

// ============================================================================
// Context.Tag
// ============================================================================

export class CircuitBreaker extends Context.Tag("CoreCircuitBreaker")<
  CircuitBreaker,
  CircuitBreakerService
>() {}

// ============================================================================
// 构造器
// ============================================================================

/**
 * 创建一个熔断器 Service 实例（自研 Effect Layer）。
 *
 * 状态机:
 *   CLOSED --recordFailure (count >= failMax)--> OPEN
 *   OPEN --allowCall (elapsed >= resetTimeoutMs)--> HALF_OPEN
 *   HALF_OPEN --recordSuccess--> CLOSED
 *   HALF_OPEN --recordFailure--> OPEN
 *   CLOSED --recordSuccess--> CLOSED (重置计数)
 */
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
      const now = opts.now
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
          // HALF_OPEN: 允许探测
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
            // 探测失败 → 重新进入 OPEN
            yield* Ref.set(ref, {
              ...state,
              state: "OPEN" as const,
              failureCount: 1,
              openedAt: t,
              lastFailureAt: t,
            })
            return
          }
          if (state.state === "OPEN") {
            // OPEN 状态再次失败：仅刷新 lastFailureAt，不重置 openedAt
            yield* Ref.set(ref, { ...state, lastFailureAt: t })
            return
          }
          // CLOSED: 累加失败计数
          const failureCount = state.failureCount + 1
          if (failureCount >= opts.failMax) {
            yield* Ref.set(ref, {
              state: "OPEN" as const,
              failureCount,
              openedAt: t,
              lastFailureAt: t,
            })
          } else {
            yield* Ref.set(ref, { ...state, failureCount, lastFailureAt: t })
          }
        }),
        getState: Ref.get(ref),
      }
    }),
  )
}

// ============================================================================
// 包装 Effect: 自动记录成功/失败
// ============================================================================

/**
 * 用熔断器包装一个 Effect。
 * - 调用前先 allowCall，若拒绝则失败为 CircuitBreakerOpenError
 * - 成功时自动 recordSuccess；失败时自动 recordFailure（保留原错误）
 */
export function withCircuitBreaker<A, E, R>(
  self: Effect.Effect<A, E, R>,
  breaker: CircuitBreakerService,
): Effect.Effect<A, E | CircuitBreakerOpenError, R> {
  return Effect.gen(function* () {
    const allowed = yield* breaker.allowCall
    if (!allowed) {
      yield* Effect.fail(
        new CircuitBreakerOpenError({
          message: `熔断器开启，请求被拒绝: ${breaker.name}`,
        }),
      )
    }
    return yield* self.pipe(
      Effect.tap(() => breaker.recordSuccess),
      Effect.tapError(() => breaker.recordFailure),
    )
  })
}

// ============================================================================
// Layer
// ============================================================================

export function circuitBreakerLayer(options: CircuitBreakerOptions = {}) {
  return Layer.effect(CircuitBreaker, makeCircuitBreaker(options))
}
