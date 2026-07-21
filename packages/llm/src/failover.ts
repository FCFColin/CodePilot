// @codepilot/llm — FailoverProvider 实现
// : 用 Stream + Effect.catchAll 表达故障切换
//
// Task P3-11：health 状态委托 CircuitBreaker 管理。
// 原本自管的 ProviderHealth { healthy, lastFailureAt } 改为每个 provider 持有一个
// CircuitBreakerService（failMax=1 模拟一次失败即切换，resetTimeoutMs=interval
// 模拟 interval 后恢复）。语义等价：CLOSED=健康，OPEN=不健康，HALF_OPEN=interval
// 后允许探测。外部 API 完全不变。

import { Effect, Ref, Stream } from 'effect';
import {
  FailoverError,
  type LLMError,
  type LLMEvent,
  type LLMRequest,
  type ToolCall,
} from './types';
import {
  ANTHROPIC_TOOL_RESULT_ROLE,
  type LLMProviderService,
  OPENAI_TOOL_RESULT_ROLE,
} from './provider';
import { makeCircuitBreaker, type CircuitBreakerService } from './circuit-breaker';

// ============================================================================
// 内部状态
// ============================================================================

interface FailoverState {
  currentIndex: number;
}

export interface FailoverProviderOptions {
  /** 健康检查间隔毫秒，对应 Python health_check_interval，默认 60000。
   *  Task P3-11：作为 CircuitBreaker 的 resetTimeoutMs。 */
  readonly healthCheckIntervalMs?: number;
}

// ============================================================================
// FailoverProviderService — 实现 LLMProviderService 接口
// ============================================================================

export type FailoverProviderService = LLMProviderService;

/**
 * 创建 FailoverProvider Service。
 * 包装多个 provider，按顺序尝试健康 provider，失败自动切换。
 * 对应 Python FailoverProvider.chat 的逻辑：
 *   1. 获取健康 provider 列表（breaker.allowCall）
 *   2. 依次尝试，成功则更新 current_index + breaker.recordSuccess
 *   3. 失败则 breaker.recordFailure，继续下一个
 *   4. 全部失败抛 FailoverError
 */
export function makeFailoverProvider(
  providers: ReadonlyArray<LLMProviderService>,
  options: FailoverProviderOptions = {},
): Effect.Effect<FailoverProviderService, FailoverError, never> {
  if (providers.length === 0) {
    // 与 Python 一致：构造时若为空直接抛错（这里用 Effect.fail 表达，调用方需处理）
    return Effect.fail(new FailoverError({ message: '至少需要一个 provider' }));
  }
  const interval = options.healthCheckIntervalMs ?? 60_000;
  return Effect.gen(function* () {
    // 为每个 provider 创建一个 CircuitBreaker（failMax=1 模拟一次失败即 OPEN）
    const breakers: CircuitBreakerService[] = [];
    for (let i = 0; i < providers.length; i++) {
      const breaker = yield* makeCircuitBreaker({
        failMax: 1,
        resetTimeoutMs: interval,
        name: providers[i].id ?? `provider-${i}`,
      });
      breakers.push(breaker);
    }
    const ref = yield* Ref.make<FailoverState>({ currentIndex: 0 });

    const getHealthy = Effect.gen(function* () {
      const healthy: Array<{ index: number; provider: LLMProviderService }> = [];
      for (let i = 0; i < providers.length; i++) {
        // allowCall 在 CLOSED/HALF_OPEN 时返回 true，OPEN 时返回 false
        // 过了 resetTimeoutMs 后 OPEN → HALF_OPEN（允许探测），等价于原 interval 恢复
        const allowed = yield* breakers[i].allowCall;
        if (allowed) {
          healthy.push({ index: i, provider: providers[i] });
        }
      }
      return healthy;
    });

    const markFailure = (index: number): Effect.Effect<void> => breakers[index].recordFailure;

    const markSuccess = (index: number): Effect.Effect<void> =>
      Effect.gen(function* () {
        yield* breakers[index].recordSuccess;
        yield* Ref.update(ref, (s) => ({ ...s, currentIndex: index }));
      });

    const tryStreamInOrder = (
      list: ReadonlyArray<{ index: number; provider: LLMProviderService }>,
      pos: number,
      request: LLMRequest,
    ): Stream.Stream<LLMEvent, LLMError> => {
      if (pos >= list.length) {
        return Stream.fail(new FailoverError({ message: '所有 provider 均失败' }));
      }
      const { index, provider } = list[pos];
      let committed = false;
      return provider.stream(request).pipe(
        // 首个事件成功后，标记为已提交并记录健康
        Stream.tap((ev) => {
          if (!committed) {
            committed = true;
            return markSuccess(index);
          }
          return Effect.void;
        }),
        // 失败：若未提交则切换到下一个 provider，已提交则透传错误
        Stream.catchAll((err) =>
          committed
            ? Stream.fail(err)
            : Stream.unwrap(
                markFailure(index).pipe(Effect.map(() => tryStreamInOrder(list, pos + 1, request))),
              ),
        ),
      );
    };

    const current = () =>
      Effect.gen(function* () {
        const state = yield* Ref.get(ref);
        return providers[state.currentIndex];
      });

    const service: FailoverProviderService = {
      id: 'failover',
      apiVersion: 'v1',
      // 工具结果角色以当前 provider 为准（混合 provider 场景下需调用方注意）
      get toolResultRole() {
        // 不能在 getter 里跑 Effect，回退到 OpenAI 默认；具体格式化由 formatToolResult 委托
        return OPENAI_TOOL_RESULT_ROLE;
      },
      stream: (request) =>
        Stream.unwrap(
          Effect.gen(function* () {
            const healthy = yield* getHealthy;
            if (healthy.length === 0) {
              return Stream.fail(new FailoverError({ message: '所有 provider 均不可用' }));
            }
            return tryStreamInOrder(healthy, 0, request);
          }),
        ),
      generate: (request) =>
        Effect.gen(function* () {
          const healthy = yield* getHealthy;
          if (healthy.length === 0) {
            yield* Effect.fail(new FailoverError({ message: '所有 provider 均不可用' }));
          }
          return yield* tryGenerateInOrder(healthy, 0, request, markFailure, markSuccess);
        }),
      nativeTools: (registry) =>
        // 委托给第一个 provider（与 Python native_tools 行为一致）
        providers[0].nativeTools(registry),
      formatToolResult: (role, toolCallId, content) =>
        providers[0].formatToolResult(role, toolCallId, content),
      formatAssistantMessage: (text, toolCalls) =>
        providers[0].formatAssistantMessage(text, toolCalls),
    };
    return service;
  });
}

/** generate（非流式）按顺序尝试。 */
function tryGenerateInOrder(
  list: ReadonlyArray<{ index: number; provider: LLMProviderService }>,
  pos: number,
  request: LLMRequest,
  markFailure: (index: number) => Effect.Effect<void>,
  markSuccess: (index: number) => Effect.Effect<void>,
): Effect.Effect<ReadonlyArray<LLMEvent>, LLMError> {
  if (pos >= list.length) {
    return Effect.fail(new FailoverError({ message: '所有 provider 均失败' }));
  }
  const { index, provider } = list[pos];
  return provider.generate(request).pipe(
    Effect.tap(() => markSuccess(index)),
    Effect.catchAll((err) =>
      Effect.gen(function* () {
        yield* markFailure(index);
        return yield* tryGenerateInOrder(list, pos + 1, request, markFailure, markSuccess);
      }),
    ),
  );
}

export { ANTHROPIC_TOOL_RESULT_ROLE, OPENAI_TOOL_RESULT_ROLE };
export type { ToolCall } from './types';
