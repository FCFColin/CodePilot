// @codepilot/core — FailoverProvider 实现 (T4.1, ARCH-007)
// 顺序故障切换 + health_check_interval 自动恢复
// 参考 packages/llm/src/failover.ts, 增加 now 注入用于测试虚拟时钟
//
// T4.1 (#19/#20/S5) 韧性装配:
//   - 消费 @codepilot/llm resilience.ts 的 retryEffect + rateLimit (内部包装每个 provider 调用)
//   - 使用 Queue.dropping 实现背压控制 (与 T3.3 事件总线协调, 满则丢弃新请求)
//   - 通过 options.resilience / options.backpressure 显式开启 (向后兼容)
//
// 状态机:
//   1. 获取健康 provider 列表 (health[i]=true 或 now - lastFailure > interval)
//   2. 依次尝试, 成功则更新 current_index + health=true
//   3. 失败则标记 health=false + lastFailure=now, 继续下一个
//   4. 全部失败抛 FailoverError

import { Effect, Queue, Ref, Schema, Scope, Stream } from "effect"
import {
  FailoverError,
  type LLMError,
  type LLMEvent,
  type LLMRequest,
  type ToolCall,
  makeRateLimiter,
  retryEffect,
  type RateLimiterOptions,
  type RateLimiterService,
  type RetryOptions,
} from "@codepilot/llm"
import {
  ANTHROPIC_TOOL_RESULT_ROLE,
  type LLMProviderService,
  OPENAI_TOOL_RESULT_ROLE,
} from "@codepilot/llm"

// ============================================================================
// 内部状态
// ============================================================================

interface ProviderHealth {
  healthy: boolean
  lastFailureAt: number
}

interface FailoverState {
  readonly providers: ReadonlyArray<LLMProviderService>
  readonly health: ReadonlyArray<ProviderHealth>
  currentIndex: number
  readonly healthCheckIntervalMs: number
}

// ============================================================================
// BackpressureError — Queue.dropping 背压拒绝错误 (#20)
// ============================================================================

/**
 * BackpressureError — 背压拒绝错误。
 *
 * 当 inflight 请求数达 backpressure.capacity 上限时, Queue.dropping 拒绝新请求,
 * 与 T3.3 事件总线 Queue.dropping 语义一致 (满则丢弃, 不阻塞生产者)。
 */
export class BackpressureError extends Schema.TaggedError<BackpressureError>()("BackpressureError", {
  message: Schema.String,
}) {}

export interface FailoverResilienceOptions {
  /** retry 选项 (#20), 默认 attempts=3 delay=500ms factor=2 maxDelay=10000ms */
  readonly retry?: RetryOptions
  /** rate-limit 选项 (#20), 默认 count=10 periodMs=60000 (10 req/min) */
  readonly rateLimit?: RateLimiterOptions
}

export interface FailoverBackpressureOptions {
  /**
   * 最大并发 inflight 请求数 (#20)。
   * Queue.dropping 容量, 满则丢弃新请求 (返回 BackpressureError)。
   * 默认 16 (与 T3.3 事件总线默认 256 不同, LLM 请求更重)。
   */
  readonly capacity?: number
}

export interface FailoverProviderOptions {
  /** 健康检查间隔毫秒, 对应 Python health_check_interval, 默认 60000 */
  readonly healthCheckIntervalMs?: number
  /** 当前时间函数 (可注入虚拟时钟用于测试) */
  readonly now?: () => number
  /**
   * 韧性配置 (#20) — 启用后消费 @codepilot/llm resilience.ts 的 retryEffect + rateLimit。
   * 未提供则不启用韧性包装 (向后兼容 T4.3 行为)。
   */
  readonly resilience?: FailoverResilienceOptions
  /**
   * 背压控制 (#20) — 启用后使用 Queue.dropping 限制 inflight 请求数。
   * 未提供则不启用背压控制 (向后兼容 T4.3 行为)。
   */
  readonly backpressure?: FailoverBackpressureOptions
}

// ============================================================================
// FailoverProviderService — 实现 LLMProviderService 接口
// ============================================================================

export type FailoverProviderService = LLMProviderService

/**
 * 创建 FailoverProvider Service。
 * 包装多个 provider, 按顺序尝试健康 provider, 失败自动切换。
 * 经过 healthCheckIntervalMs 后, 不健康的 provider 自动恢复健康。
 *
 * T4.1 (#20): 可选消费 @codepilot/llm resilience.ts 的 retryEffect + rateLimit,
 *             可选使用 Queue.dropping 实现背压控制 (与 T3.3 事件总线协调)。
 */
export function makeFailoverProvider(
  providers: ReadonlyArray<LLMProviderService>,
  options: FailoverProviderOptions = {},
): Effect.Effect<FailoverProviderService, FailoverError, never> {
  if (providers.length === 0) {
    return Effect.fail(
      new FailoverError({ message: "FailoverProvider 至少需要一个 provider" }),
    )
  }
  const interval = options.healthCheckIntervalMs ?? 60_000
  const nowFn = options.now ?? (() => Date.now())

  // T4.1 (#20): 韧性配置默认值
  const resilienceEnabled = options.resilience !== undefined
  const retryOpts: Required<RetryOptions> = {
    attempts: options.resilience?.retry?.attempts ?? 3,
    delay: options.resilience?.retry?.delay ?? 500,
    factor: options.resilience?.retry?.factor ?? 2,
    maxDelay: options.resilience?.retry?.maxDelay ?? 10_000,
    retryIf: options.resilience?.retry?.retryIf ?? ((e: unknown) => {
      // 默认重试瞬时错误 (load failed / econnreset / etimedout 等)
      const msg = String(e instanceof Error ? e.message : e).toLowerCase()
      return [
        "load failed",
        "network connection was lost",
        "network request failed",
        "failed to fetch",
        "econnreset",
        "econnrefused",
        "etimedout",
        "socket hang up",
      ].some((m) => msg.includes(m))
    }),
  }

  // T4.1 (#20): 背压配置默认值
  const backpressureEnabled = options.backpressure !== undefined
  const backpressureCapacity = options.backpressure?.capacity ?? 16

  return Effect.gen(function* () {
    const ref = yield* Ref.make<FailoverState>({
      providers,
      health: providers.map(() => ({ healthy: true, lastFailureAt: 0 })),
      currentIndex: 0,
      healthCheckIntervalMs: interval,
    })

    // T4.1 (#20): rate-limiter 实例 (resilience.ts makeRateLimiter)
    const rateLimiter: RateLimiterService | null = resilienceEnabled
      ? yield* makeRateLimiter(
          options.resilience?.rateLimit ?? { count: 10, periodMs: 60_000 },
        )
      : null

    // T4.1 (#20): Queue.dropping 背压队列 (与 T3.3 事件总线协调)
    // 满则丢弃新请求 (返回 BackpressureError), 不阻塞生产者
    // P1-D3.3.5: 当 Scope 可用时 (Layer.scoped 装配场景) 通过 acquireRelease 注册
    //   Queue.shutdown finalizer, 确保 Layer 卸载时 Queue 被显式释放, 避免资源泄漏
    //   (与 event-bus.ts Layer.scoped + addFinalizer 模式一致)。
    //   当 Scope 不可用时 (直接 Effect.runPromise 调用, 如测试) 降级为无 finalizer,
    //   保持向后兼容 (R 通道保持 never, 不强制调用方提供 Scope)。
    const backpressureQueue: Queue.Queue<symbol> | null = backpressureEnabled
      ? yield* Effect.gen(function* () {
          const scopeOpt = yield* Effect.serviceOption(Scope.Scope)
          if (scopeOpt._tag === "Some") {
            return yield* Effect.acquireRelease(
              Queue.dropping<symbol>(backpressureCapacity),
              (queue) => Queue.shutdown(queue),
            ).pipe(Effect.provideService(Scope.Scope, scopeOpt.value))
          }
          return yield* Queue.dropping<symbol>(backpressureCapacity)
        })
      : null

    const now = nowFn

    const getHealthy = Effect.gen(function* () {
      const state = yield* Ref.get(ref)
      const t = now()
      const updated: ProviderHealth[] = []
      const healthy: Array<{ index: number; provider: LLMProviderService }> = []
      const recovered: string[] = []
      for (let i = 0; i < state.providers.length; i++) {
        const h = state.health[i]
        if (h.healthy) {
          healthy.push({ index: i, provider: state.providers[i] })
          updated.push(h)
        } else if (t - h.lastFailureAt > state.healthCheckIntervalMs) {
          // 恢复健康
          healthy.push({ index: i, provider: state.providers[i] })
          updated.push({ healthy: true, lastFailureAt: h.lastFailureAt })
          recovered.push(state.providers[i].id)
        } else {
          updated.push(h)
        }
      }
      // P1-D10.1.1: 健康恢复日志 (批量记录本次轮询中恢复的 provider)
      if (recovered.length > 0) {
        yield* Effect.logInfo("[Failover] provider recovered", { providers: recovered })
      }
      if (updated.some((h, i) => h !== state.health[i])) {
        yield* Ref.update(ref, (s) => ({ ...s, health: updated }))
      }
      return healthy
    })

    const markFailure = (index: number) =>
      Ref.update(ref, (s) => {
        const health = s.health.map((h, i) =>
          i === index ? { healthy: false, lastFailureAt: now() } : h,
        )
        return { ...s, health }
      })

    const markSuccess = (index: number) =>
      Ref.update(ref, (s) => {
        const health = s.health.map((h, i) =>
          i === index ? { healthy: true, lastFailureAt: h.lastFailureAt } : h,
        )
        return { ...s, currentIndex: index, health }
      })

    // T4.1 (#20): retry 包装单个 provider 调用 (内部层, 故障切换之前)
    const withRetry = <A, E extends LLMError>(
      eff: Effect.Effect<A, E, never>,
    ): Effect.Effect<A, E, never> => {
      if (!resilienceEnabled) return eff
      // P1-D10.1.1: retry 触发日志 — 通过 tapError 在每次失败时记录, 后续由 retryEffect 决定是否重试
      const logged = eff.pipe(
        Effect.tapError((err) =>
          Effect.logWarning("[Failover] retry triggered", { error: String(err) }),
        ),
      ) as Effect.Effect<A, E, never>
      // retryEffect 期望 Effect<E, R>, 这里 E extends LLMError 满足
      return retryEffect(logged, retryOpts) as Effect.Effect<A, E, never>
    }

    // T4.1 (#20): rate-limit 包装 (外部层, 限制总速率)
    const withRateLimit = <A, E extends LLMError>(
      eff: Effect.Effect<A, E, never>,
    ): Effect.Effect<A, E, never> => {
      if (rateLimiter === null) return eff
      return Effect.gen(function* () {
        yield* rateLimiter.acquire
        // P1-D10.1.1: rate-limit 命中日志 (请求经过限流器)
        yield* Effect.logWarning("[Failover] rate-limit hit", { provider: "failover" })
        return yield* eff
      }) as Effect.Effect<A, E, never>
    }

    // T4.1 (#20): Queue.dropping 背压包装 (入口层, 与 T3.3 事件总线协调)
    // 满则丢弃新请求 (返回 BackpressureError), 不阻塞生产者
    const withBackpressure = <A, E extends LLMError>(
      eff: Effect.Effect<A, E, never>,
    ): Effect.Effect<A, E | BackpressureError, never> => {
      if (backpressureQueue === null) return eff as Effect.Effect<A, E | BackpressureError, never>
      return Effect.gen(function* () {
        const slot = Symbol("failover-request-slot")
        const offered = yield* Queue.offer(backpressureQueue, slot)
        if (!offered) {
          // 队列满 → 丢弃新请求 (与 T3.3 事件总线 dropping 语义一致)
          // P1-D10.1.1: backpressure 拒绝日志
          const queueSize = yield* Queue.size(backpressureQueue)
          yield* Effect.logWarning("[Failover] backpressure rejected", {
            queueSize,
            capacity: backpressureCapacity,
          })
          return yield* Effect.fail(
            new BackpressureError({
              message: `FailoverProvider 背压拒绝: inflight 达上限 ${backpressureCapacity}`,
            }),
          )
        }
        // 请求完成后释放槽位 (Queue.take 移除一个元素, 因为刚 offer 成功所以队列非空)
        return yield* eff.pipe(
          Effect.ensuring(
            Queue.take(backpressureQueue).pipe(Effect.ignore),
          ),
        ) as Effect.Effect<A, E | BackpressureError, never>
      })
    }

    // T4.1 (#20): 完整韧性链 = backpressure → rate-limit → retry → provider 调用
    const withResilienceChain = <A, E extends LLMError>(
      eff: Effect.Effect<A, E, never>,
    ): Effect.Effect<A, E | BackpressureError, never> => {
      return withBackpressure(withRateLimit(withRetry(eff)))
    }

    const tryStreamInOrder = (
      list: ReadonlyArray<{ index: number; provider: LLMProviderService }>,
      pos: number,
      request: LLMRequest,
    ): Stream.Stream<LLMEvent, LLMError> => {
      if (pos >= list.length) {
        // P1-D10.1.2: 全部 provider 失败 logError
        return Stream.unwrap(
          Effect.logError("[Failover] all providers failed", { request: request.model.model }).pipe(
            Effect.andThen(Stream.fail(new FailoverError({ message: "所有 provider 均失败" }))),
          ),
        )
      }
      const { index, provider } = list[pos]
      let committed = false
      return provider.stream(request).pipe(
        Stream.tap((ev) => {
          if (!committed) {
            committed = true
            return markSuccess(index)
          }
          return Effect.void
        }),
        Stream.catchAll((err) =>
          committed
            ? Stream.fail(err)
            : Stream.unwrap(
                Effect.gen(function* () {
                  // P1-D10.1.1: provider 故障切换 logWarning (含失败原因)
                  yield* Effect.logWarning("[Failover] provider failed over", {
                    provider: provider.id,
                    reason: String(err),
                  })
                  yield* markFailure(index)
                  return tryStreamInOrder(list, pos + 1, request)
                }),
              ),
        ),
      )
    }

    const service: FailoverProviderService = {
      id: "failover",
      apiVersion: "v1",
      get toolResultRole() {
        return OPENAI_TOOL_RESULT_ROLE
      },
      stream: (request) =>
        Stream.unwrap(
          Effect.gen(function* () {
            const healthy = yield* getHealthy
            if (healthy.length === 0) {
              return Stream.fail(
                new FailoverError({ message: "所有 provider 均不可用" }),
              )
            }
            return tryStreamInOrder(healthy, 0, request)
          }),
        ),
      generate: (request) =>
        Effect.gen(function* () {
          const healthy = yield* getHealthy
          if (healthy.length === 0) {
            yield* Effect.fail(
              new FailoverError({ message: "所有 provider 均不可用" }),
            )
          }
          // T4.1 (#20): 韧性链包装 generate 入口
          const inner = tryGenerateInOrder(healthy, 0, request, markFailure, markSuccess)
          if (resilienceEnabled || backpressureEnabled) {
            // BackpressureError 转换为 FailoverError (LLMError union 成员) 以匹配
            // LLMProviderService.generate 接口签名 (Effect<..., LLMError, ...>)
            return yield* withResilienceChain(inner).pipe(
              Effect.mapError((err: LLMError | BackpressureError) =>
                err instanceof BackpressureError
                  ? new FailoverError({ message: `背压拒绝: ${err.message}` })
                  : err,
              ),
            )
          }
          return yield* inner
        }),
      nativeTools: (registry) => providers[0].nativeTools(registry),
      formatToolResult: (role, toolCallId, content) =>
        providers[0].formatToolResult(role, toolCallId, content),
      formatAssistantMessage: (text, toolCalls) =>
        providers[0].formatAssistantMessage(text, toolCalls),
    }
    return service
  })
}

/** generate (非流式) 按顺序尝试。 */
function tryGenerateInOrder(
  list: ReadonlyArray<{ index: number; provider: LLMProviderService }>,
  pos: number,
  request: LLMRequest,
  markFailure: (index: number) => Effect.Effect<void>,
  markSuccess: (index: number) => Effect.Effect<void>,
): Effect.Effect<ReadonlyArray<LLMEvent>, LLMError> {
  if (pos >= list.length) {
    // P1-D10.1.2: 全部 provider 失败 logError
    return Effect.logError("[Failover] all providers failed", {
      request: request.model.model,
    }).pipe(Effect.andThen(Effect.fail(new FailoverError({ message: "所有 provider 均失败" }))))
  }
  const { index, provider } = list[pos]
  return provider.generate(request).pipe(
    Effect.tap(() => markSuccess(index)),
    Effect.catchAll((err) =>
      Effect.gen(function* () {
        // P1-D10.1.1: provider 故障切换 logWarning (含失败原因)
        yield* Effect.logWarning("[Failover] provider failed over", {
          provider: provider.id,
          reason: String(err),
        })
        yield* markFailure(index)
        return yield* tryGenerateInOrder(list, pos + 1, request, markFailure, markSuccess)
      }),
    ),
  )
}

export { ANTHROPIC_TOOL_RESULT_ROLE, OPENAI_TOOL_RESULT_ROLE }
export type { ToolCall } from "@codepilot/llm"
