// @codepilot/llm — FailoverProvider 实现
// 对应 Python: providers._impl.failover_provider.FailoverProvider
// 全盘 Effect-TS (ADR-024): 用 Stream + Effect.catchAll 表达故障切换

import { Effect, Ref, Stream } from "effect"
import {
  FailoverError,
  type LLMError,
  type LLMEvent,
  type LLMRequest,
  type ToolCall,
} from "./types"
import {
  ANTHROPIC_TOOL_RESULT_ROLE,
  type LLMProviderService,
  OPENAI_TOOL_RESULT_ROLE,
} from "./provider"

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

export interface FailoverProviderOptions {
  /** 健康检查间隔毫秒，对应 Python health_check_interval，默认 60000 */
  readonly healthCheckIntervalMs?: number
}

// ============================================================================
// FailoverProviderService — 实现 LLMProviderService 接口
// ============================================================================

export type FailoverProviderService = LLMProviderService

/**
 * 创建 FailoverProvider Service。
 * 包装多个 provider，按顺序尝试健康 provider，失败自动切换。
 * 对应 Python FailoverProvider.chat 的逻辑：
 *   1. 获取健康 provider 列表（health[i] 或 now - last_failure > interval）
 *   2. 依次尝试，成功则更新 current_index + health=True
 *   3. 失败则标记 health=False + last_failure=now，继续下一个
 *   4. 全部失败抛 ProviderFailoverError
 */
export function makeFailoverProvider(
  providers: ReadonlyArray<LLMProviderService>,
  options: FailoverProviderOptions = {},
): Effect.Effect<FailoverProviderService, never, never> {
  if (providers.length === 0) {
    // 与 Python 一致：构造时若为空直接抛错（这里用 Effect.fail 表达，调用方需处理）
    return Effect.fail(new FailoverError({ message: "至少需要一个 provider" })) as unknown as Effect.Effect<FailoverProviderService, never, never>
  }
  const interval = options.healthCheckIntervalMs ?? 60_000
  return Ref.make<FailoverState>({
    providers,
    health: providers.map(() => ({ healthy: true, lastFailureAt: 0 })),
    currentIndex: 0,
    healthCheckIntervalMs: interval,
  }).pipe(
    Effect.map((ref): FailoverProviderService => {
      const now = () => Date.now()

      const getHealthy = Effect.gen(function* () {
        const state = yield* Ref.get(ref)
        const t = now()
        const updated: ProviderHealth[] = []
        const healthy: Array<{ index: number; provider: LLMProviderService }> = []
        for (let i = 0; i < state.providers.length; i++) {
          const h = state.health[i]
          if (h.healthy) {
            healthy.push({ index: i, provider: state.providers[i] })
            updated.push(h)
          } else if (t - h.lastFailureAt > state.healthCheckIntervalMs) {
            // 恢复健康
            healthy.push({ index: i, provider: state.providers[i] })
            updated.push({ healthy: true, lastFailureAt: h.lastFailureAt })
          } else {
            updated.push(h)
          }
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

      const tryStreamInOrder = (
        list: ReadonlyArray<{ index: number; provider: LLMProviderService }>,
        pos: number,
        request: LLMRequest,
      ): Stream.Stream<LLMEvent, LLMError> => {
        if (pos >= list.length) {
          return Stream.fail(new FailoverError({ message: "所有 provider 均失败" }))
        }
        const { index, provider } = list[pos]
        let committed = false
        return provider.stream(request).pipe(
          // 首个事件成功后，标记为已提交并记录健康
          Stream.tap((ev) => {
            if (!committed) {
              committed = true
              return markSuccess(index)
            }
            return Effect.void
          }),
          // 失败：若未提交则切换到下一个 provider，已提交则透传错误
          Stream.catchAll((err) =>
            committed
              ? Stream.fail(err)
              : Stream.unwrap(
                  markFailure(index).pipe(Effect.map(() => tryStreamInOrder(list, pos + 1, request))),
                ),
          ),
        )
      }

      const current = () =>
        Effect.gen(function* () {
          const state = yield* Ref.get(ref)
          return state.providers[state.currentIndex]
        })

      return {
        id: "failover",
        apiVersion: "v1",
        // 工具结果角色以当前 provider 为准（混合 provider 场景下需调用方注意）
        get toolResultRole() {
          // 不能在 getter 里跑 Effect，回退到 OpenAI 默认；具体格式化由 formatToolResult 委托
          return OPENAI_TOOL_RESULT_ROLE
        },
        stream: (request) =>
          Stream.unwrap(
            Effect.gen(function* () {
              const healthy = yield* getHealthy
              if (healthy.length === 0) {
                return Stream.fail(new FailoverError({ message: "所有 provider 均不可用" }))
              }
              return tryStreamInOrder(healthy, 0, request)
            }),
          ),
        generate: (request) =>
          Effect.gen(function* () {
            const healthy = yield* getHealthy
            if (healthy.length === 0) {
              yield* Effect.fail(new FailoverError({ message: "所有 provider 均不可用" }))
            }
            return yield* tryGenerateInOrder(healthy, 0, request, ref, markFailure, markSuccess)
          }),
        nativeTools: (registry) =>
          // 委托给第一个 provider（与 Python native_tools 行为一致）
          providers[0].nativeTools(registry),
        formatToolResult: (role, toolCallId, content) =>
          providers[0].formatToolResult(role, toolCallId, content),
        formatAssistantMessage: (text, toolCalls) =>
          providers[0].formatAssistantMessage(text, toolCalls),
      }
    }),
  )
}

/** generate（非流式）按顺序尝试。 */
function tryGenerateInOrder(
  list: ReadonlyArray<{ index: number; provider: LLMProviderService }>,
  pos: number,
  request: LLMRequest,
  ref: Ref.Ref<FailoverState>,
  markFailure: (index: number) => Effect.Effect<void>,
  markSuccess: (index: number) => Effect.Effect<void>,
): Effect.Effect<ReadonlyArray<LLMEvent>, LLMError> {
  if (pos >= list.length) {
    return Effect.fail(new FailoverError({ message: "所有 provider 均失败" }))
  }
  const { index, provider } = list[pos]
  return provider.generate(request).pipe(
    Effect.tap(() => markSuccess(index)),
    Effect.catchAll((err) =>
      Effect.gen(function* () {
        yield* markFailure(index)
        return yield* tryGenerateInOrder(list, pos + 1, request, ref, markFailure, markSuccess)
      }),
    ),
  )
}

export { ANTHROPIC_TOOL_RESULT_ROLE, OPENAI_TOOL_RESULT_ROLE }
export type { ToolCall } from "./types"