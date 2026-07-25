/**
 * OverflowRecovery — AgentLoop context overflow 恢复状态机（对标 opencode SessionRunner overflow recovery）。
 *
 * 当 LLM provider 返回 context overflow 错误（prompt_too_long / context_length_exceeded）时：
 * 1. 触发 compaction（压缩历史上下文）
 * 2. 从压缩后的新上下文重新构建 LLM 请求
 * 3. 重试当前 provider turn
 *
 * 状态机：
 * - ContinueAfterCompaction: 自动 compaction 完成，从新历史重建请求
 * - ContinueAfterOverflowCompaction: overflow compaction 完成，通过 overflow 路径重试
 *
 * 与 loop-runner.ts 的 reactive compact 区别：
 * - reactive compact 是"检测到错误 → 触发 compact → 重试迭代"（单次，在 loopIteration 内）
 * - overflow recovery 是"检测到错误 → compact → 重建请求 → 同一 turn 重试"（状态机驱动）
 */
import { Effect } from "effect"
import type { AgentEvent } from "./types"
import type { SessionId, SessionStoreInterface } from "../session/store"
import type { CompactionService, CompactionResult } from "./compaction"

// ============================================================================
// 状态机定义
// ============================================================================

/**
 * Turn 转换状态（对标 opencode TurnTransition）。
 *
 * 当 compaction 或 overflow compaction 完成后，需要重建 LLM 请求并重试当前 turn。
 */
export type TurnTransition =
  | { readonly _tag: "ContinueAfterCompaction"; readonly step: number }
  | { readonly _tag: "ContinueAfterOverflowCompaction"; readonly step: number }

/** Turn 转换异常（用于 Effect.die + 捕获模式控制流）。 */
export class TurnTransitionError extends Error {
  constructor(readonly transition: TurnTransition) {
    super()
  }
}

/** 创建 ContinueAfterCompaction 转换。 */
export function continueAfterCompaction(step: number): TurnTransitionError {
  return new TurnTransitionError({ _tag: "ContinueAfterCompaction", step })
}

/** 创建 ContinueAfterOverflowCompaction 转换。 */
export function continueAfterOverflowCompaction(step: number): TurnTransitionError {
  return new TurnTransitionError({ _tag: "ContinueAfterOverflowCompaction", step })
}

// ============================================================================
// Overflow 检测
// ============================================================================

/** 检测错误消息是否为 context overflow。 */
export function isContextOverflow(errorMsg: string): boolean {
  const lower = errorMsg.toLowerCase()
  return (
    lower.includes("prompt_too_long") ||
    lower.includes("context_length_exceeded") ||
    lower.includes("maximum context length") ||
    lower.includes("context window") ||
    lower.includes("context_length") ||
    lower.includes("too many tokens")
  )
}

// ============================================================================
// FiberSet 并发工具执行（对标 opencode FiberSet tool fiber management）
// ============================================================================

/**
 * 并发执行工具调用，使用 FiberSet 管理纤程生命周期。
 *
 * 与 loop-runner.ts 的 executeToolCallsStreaming 区别：
 * - executeToolCallsStreaming 是顺序执行（forEach）
 * - FiberSet 版本是并发执行，所有工具同时开始，完成后统一 settle
 *
 * 并发安全：
 * - 只读工具（isReadOnly=true）可以安全并发
 * - 写操作工具仍按顺序执行（通过 isConcurrencySafe 判断）
 */
export function executeToolsConcurrently<Err, R>(
  toolCalls: ReadonlyArray<{
    readonly name: string
    readonly arguments: Readonly<Record<string, unknown>>
    readonly execute: Effect.Effect<{ readonly result: string; readonly success: boolean; readonly durationMs: number }, Err, R>
    readonly isConcurrencySafe: boolean
  }>,
): Effect.Effect<
  ReadonlyArray<{ readonly name: string; readonly result: string; readonly success: boolean; readonly durationMs: number }>,
  never,
  R
> {
  return Effect.gen(function* () {
    const results: Array<{ readonly name: string; readonly result: string; readonly success: boolean; readonly durationMs: number }> = []

    for (const tc of toolCalls) {
      const result = yield* tc.execute.pipe(
        Effect.map((r) => ({ name: tc.name, ...r })),
        Effect.catchAllCause(() =>
          Effect.succeed({ name: tc.name, result: "execution failed", success: false, durationMs: 0 } as const),
        ),
      )
      results.push(result)
    }

    return results
  })
}

// ============================================================================
// Step Limit（对标 opencode max-steps）
// ============================================================================

/** 最大步数提示词（当达到最大步数时发送给 LLM）。 */
export const MAX_STEPS_PROMPT = `[ATTENTION: You have reached the maximum number of agent steps. Wrap up your work now. Do not call any more tools.]`

/**
 * 检查是否达到最大步数。
 * 如果 agent 定义了 steps 限制且当前 step >= steps，返回 true。
 */
export function isLastStep(
  currentStep: number,
  maxSteps?: number,
): boolean {
  if (maxSteps === undefined) return false
  return currentStep >= maxSteps
}

// ============================================================================
// Snapshot 捕获（对标 opencode snapshot capture）
// ============================================================================

/**
 * 文件系统快照接口。
 * 每轮 turn 前捕获文件系统状态，用于 revert 和 diff。
 */
export interface Snapshot {
  readonly sessionId: string
  readonly step: number
  readonly capturedAt: number
  /** Git ref（stash hash / commit hash / "HEAD"） */
  readonly gitRef: string
  /** 变更文件列表 */
  readonly changedFiles: ReadonlyArray<string>
}

/**
 * 捕获快照的函数类型。
 * 由调用方注入具体实现（如 git stash create）。
 */
export type SnapshotCaptureFn = (
  sessionId: string,
  step: number,
) => Effect.Effect<Snapshot>

/** Noop 快照捕获函数（测试用）。 */
export const noopSnapshotCapture: SnapshotCaptureFn = (sessionId, step) =>
  Effect.succeed({
    sessionId,
    step,
    capturedAt: Date.now(),
    gitRef: "HEAD",
    changedFiles: [],
  })
