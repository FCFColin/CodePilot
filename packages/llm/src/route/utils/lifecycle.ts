// packages/llm/src/route/utils/lifecycle.ts
// Provider 生命周期 hooks（共享 utils，Task P1-19）
//
// 提供 provider 在请求/流式调用的关键节点触发自定义逻辑的钩子机制。
// 当前实现为最小可用版本（onRequest / onStreamStart / onStreamEnd / onError / onCleanup），
// 不引入额外的 service 抽象，由 provider 自行注入。
//
// 与 OpenCode 的 protocols/utils/lifecycle.ts 设计不同 —— OpenCode 的 Lifecycle
// 是事件级状态机（stepStart / textStart / textEnd / reasoningStart / reasoningEnd /
// stepFinish / finish），用于跟踪 OpenCode 复杂的 step-start/text-start/text-end
// 事件流。CodePilot 的事件模型更简单（TextDelta / ThinkingDelta / ToolCall /
// Usage / Done 都是终结性 delta，无 start/end 配对），故此处聚焦 provider 级
// lifecycle 而非事件级 lifecycle。

import { Effect } from "effect"
import type { LLMError, LLMRequest } from "../../types"

// ============================================================================
// Lifecycle hooks 接口
// ============================================================================

/**
 * Provider 生命周期 hooks。
 *
 * 所有 hooks 都是 Effect 返回（同步 hook 也用 `Effect.sync`/`Effect.void`），
 * 以支持异步场景（如 metric flush / cache write / token refresh）。
 */
export interface ProviderLifecycleHooks {
  /** provider 初始化时调用一次（Layer 构造时）。 */
  readonly onInit?: () => Effect.Effect<void, never>
  /** 每次请求开始前调用（含 generate / stream）。 */
  readonly onRequest?: (request: LLMRequest) => Effect.Effect<void, never>
  /** 流式开始时调用（在 stream() 入口）。 */
  readonly onStreamStart?: (request: LLMRequest) => Effect.Effect<void, never>
  /** 流式或请求正常结束时调用。 */
  readonly onStreamEnd?: (request: LLMRequest) => Effect.Effect<void, never>
  /** 流式或请求出错时调用。错误会继续向上传递。 */
  readonly onError?: (
    request: LLMRequest,
    error: LLMError,
  ) => Effect.Effect<void, never>
  /** provider 销毁时调用一次（Layer finalize）。 */
  readonly onCleanup?: () => Effect.Effect<void, never>
}

// ============================================================================
// 默认 lifecycle
// ============================================================================

/** 所有 hooks 为 no-op 的默认 lifecycle。 */
export const defaultLifecycle: ProviderLifecycleHooks = {}

const noop = Effect.void

/**
 * 包装一组 hooks，缺失的 hook 用 no-op 填充。
 *
 * 调用方可以安全地 `withDefaults(hooks).onRequest?.(req)`，
 * 不需逐个判空。
 */
export function withDefaults(
  hooks: ProviderLifecycleHooks,
): Required<ProviderLifecycleHooks> {
  return {
    onInit: hooks.onInit ?? (() => noop),
    onRequest: hooks.onRequest ?? (() => noop),
    onStreamStart: hooks.onStreamStart ?? (() => noop),
    onStreamEnd: hooks.onStreamEnd ?? (() => noop),
    onError: hooks.onError ?? (() => noop),
    onCleanup: hooks.onCleanup ?? (() => noop),
  }
}

// ============================================================================
// 辅助 Effect 组合器
// ============================================================================

/**
 * 在请求前后运行 lifecycle hooks 的辅助 Effect。
 * - 先运行 onRequest
 * - 执行 body Effect
 * - 成功时运行 onStreamEnd；失败时运行 onError 并向上传递错误
 *
 * 用法：
 * ```ts
 * return withRequestLifecycle(hooks, request, body)
 * ```
 */
export function withRequestLifecycle<R, A>(
  hooks: ProviderLifecycleHooks,
  request: LLMRequest,
  body: Effect.Effect<A, LLMError, R>,
): Effect.Effect<A, LLMError, R> {
  const h = withDefaults(hooks)
  return Effect.gen(function* () {
    yield* h.onRequest(request)
    return yield* body.pipe(
      Effect.tap(() => h.onStreamEnd(request)),
      Effect.catchAll((err) =>
        Effect.gen(function* () {
          yield* h.onError(request, err)
          return yield* Effect.fail(err)
        }),
      ),
    )
  })
}
