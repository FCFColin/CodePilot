// @codepilot/core/session — Overflow Recovery（Task 5.3）
//
// 参考 opencode session/runner/llm.ts 的 overflow 恢复逻辑（432 行），
// 省略 TurnTransition 缺陷机制与 SessionRunner 编排细节：
// 仅保留"检测 overflow → compact → rebuild → 重试一次"的核心代数。
//
// 设计原则：
// - 不直接依赖 SystemContext / provider-error / SessionCompaction，
//   通过 OverflowRecoveryDeps 注入 detect / compact / rebuildRequest。
// - maxRetries=1（不递归），避免无限重试循环。
// - error channel 透传原错误（detect 返回 false 时），或追加 OverflowRecoveryError。
//
// 后续接入 SystemContext 的接口约定：
//   detect       ← isContextOverflowFailure（@codepilot/llm/provider-error）
//   compact      ← SessionCompaction.compactAfterOverflow({ sessionID, entries, model, request })
//   rebuildRequest ← SessionHistory.entriesForRunner + LLM.request({...})
// 调用方在 Effect.gen 中构造 deps 后传入 withOverflowRecovery(providerTurn, deps)。

import { Effect, Schema } from 'effect';

// ============================================================================
// OverflowRecoveryConfig
// ============================================================================

export interface OverflowRecoveryConfig {
  /** 最大重试次数（不含首次尝试），默认 1（不递归） */
  readonly maxRetries: number;
}

export const DEFAULT_OVERFLOW_CONFIG: OverflowRecoveryConfig = {
  maxRetries: 1,
};

// ============================================================================
// OverflowRecoveryDeps — 注入式依赖
// ============================================================================

/**
 * Overflow 恢复依赖：由调用方注入具体实现。
 *
 * @template A - 成功值类型（通常是 LLM 请求结果或 Stream）
 */
export interface OverflowRecoveryDeps<A> {
  /** 检测错误是否为 context overflow（可恢复）。 */
  readonly detect: (error: unknown) => boolean;
  /** 压缩 history（如 SessionCompaction.compactAfterOverflow）。 */
  readonly compact: <R>() => Effect.Effect<void, never, R>;
  /** 重建请求并重新执行（如重新加载 history + 构造 LLMRequest + llm.stream）。 */
  readonly rebuildRequest: <R>() => Effect.Effect<A, never, R>;
}

// ============================================================================
// OverflowRecoveryError
// ============================================================================

export class OverflowRecoveryError extends Schema.TaggedError<OverflowRecoveryError>()(
  'OverflowRecoveryError',
  {
    reason: Schema.String,
    cause: Schema.Unknown,
  },
) {}

// ============================================================================
// withOverflowRecovery — 主函数
// ============================================================================

/**
 * 包装一个 Effect，加入 overflow 恢复逻辑。
 *
 * 流程：
 * 1. 执行原 effect
 * 2. 失败时调用 detect(error)：
 *    - false → 透传原错误（保持 error channel E 不变）
 *    - true → compact → rebuildRequest → 重试（最多 maxRetries 次）
 * 3. 重试后仍失败 → 抛 OverflowRecoveryError（包装最后一次错误）
 *
 * 不递归：重试内部不再触发 recovery（rebuildRequest 注入的是无 recovery 的纯重试）。
 */
export function withOverflowRecovery<R, A, E>(
  effect: Effect.Effect<A, E, R>,
  deps: OverflowRecoveryDeps<A>,
  config: OverflowRecoveryConfig = DEFAULT_OVERFLOW_CONFIG,
): Effect.Effect<A, E | OverflowRecoveryError, R> {
  // config.maxRetries 当前固定为 1（不递归）；保留参数以便未来扩展多轮恢复
  void config;
  return effect.pipe(
    Effect.catchAll((err): Effect.Effect<A, E | OverflowRecoveryError, R> => {
      // 非 overflow 错误：透传原错误（保持 error channel E 不变）
      if (!deps.detect(err)) {
        return Effect.fail(err);
      }
      // overflow：compact → rebuild → 重试一次（不递归）
      return deps.compact<R>().pipe(
        Effect.flatMap(() => deps.rebuildRequest<R>()),
        Effect.mapError(
          (rebuildErr): OverflowRecoveryError =>
            new OverflowRecoveryError({
              reason: 'compact or rebuild failed',
              cause: rebuildErr,
            }),
        ),
      );
    }),
  );
}
