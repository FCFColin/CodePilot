/**
 * SessionRunner LLM 内部装配 + 纯函数辅助（由 llm.ts 拆分；Task 3.3 合并 internals + helpers）。
 *
 * 职责：
 * - `getPendingInputs` / `markPromoted`: Session Input DB helpers 的 Effect 封装。
 * - `renderSystemPrompt`: 将 SystemContext Snapshot 渲染为 system prompt（stub，后续 P1 完善）。
 *   这些函数无 Service 依赖，接受 db / snapshot 等参数后返回 Effect。
 * - `buildSessionRunnerInternals(config)` — 构造 SessionRunner 内部运行时。
 *
 *   从环境解析 SessionStore / SessionContextEpoch / SessionRunnerModel / DrizzleDbService /
 *   AgentEventBus / SessionSnapshots / SessionHistory（通过各子工厂各自的 Effect.gen yield），
 *   结合 config（provider / toolRegistry / executeTool）组装 run 函数。
 *
 *   装配顺序：
 *   1. PreservedSegment 内存 Ref（Task P1-16 SubTask 16.1，约束：不修改 DB schema）。
 *   2. makeCompactIfNeeded（yield SessionStore）。
 *   3. makeToolMaterialization（纯工厂，无 Service 依赖）。
 *   4. makeHandlePromotion（yield SessionStore | DrizzleDbService）。
 *   5. makeRunTurnAttempt（yield SessionStore | SessionContextEpoch | SessionRunnerModel |
 *      SessionHistory | SessionSnapshots | AgentEventBus；注入 compactIfNeeded /
 *      toolMaterialization / handlePromotion）。
 *   6. makeRunSessionLoop（yield SessionSnapshots | DrizzleDbService | AgentEventBus；
 *      注入 runTurnAttempt）。
 *   7. run 对外句柄：runSessionLoop + 兜底 catchAllCause 映射为 SessionRunnerError。
 *
 *   返回 `Effect<SessionRunnerInternals, never, SessionStore | SessionContextEpoch |
 *   SessionRunnerModel | DrizzleDbService | AgentEventBus | SessionSnapshots | SessionHistory>`。
 *
 * - 错误通道类型显式声明（AGENTS.md）
 * - Effect.uninterruptibleMask 包裹 settle（在 compact.ts），防止工具执行被中断
 * - FiberSet 管理并发工具物化 fiber
 */
import { Cause, Effect, Ref } from "effect"
import {
  DrizzleDbService,
  getSessionInputPending,
  markSessionInputPromoted,
  type Database,
  type SessionInputRow,
} from "@codepilot/db"
import { SessionHistory } from "../../history"
import { SessionSnapshots } from "../../snapshot"
import { SessionContextEpoch } from "../../../system-context/epoch"
import type { Snapshot } from "../../../system-context"
import { AgentEventBus } from "../../../agent/event-bus"
import { SessionRunnerModel } from "../model"
import { SessionStore } from "../../store"
import { type PreservedSegment } from "../../snip-compaction"
import type { ToolRequirements } from "@codepilot/tool"
import type { SessionRunnerConfig, SessionRunnerInternals } from "./types"
import { SessionRunnerError } from "./types"
import {
  makeCompactIfNeeded,
  makeHandlePromotion,
  makeToolMaterialization,
} from "./compact"
import { makeRunSessionLoop, makeRunTurnAttempt } from "./session-loop"

// ============================================================================
// 辅助：Session Input（DB helpers → Effect 封装）
// ============================================================================

export const getPendingInputs = (
  db: Database,
  sessionID: string,
): Effect.Effect<SessionInputRow[], never, never> =>
  Effect.promise(() => getSessionInputPending(db, sessionID))

export const markPromoted = (
  db: Database,
  id: string,
): Effect.Effect<void, never, never> =>
  Effect.promise(() => markSessionInputPromoted(db, id))

// ============================================================================
// 辅助：System Prompt 渲染（stub，后续 P1 完善）
// ============================================================================

/** 将 SystemContext Snapshot 渲染为 system prompt（本切片为简化版）。 */
export const renderSystemPrompt = (snapshot: Snapshot): string => {
  const parts: string[] = ["You are CodePilot, an AI coding assistant."]
  if (snapshot.values.size > 0) {
    parts.push("\n## System Context")
    for (const [key, value] of snapshot.values) {
      parts.push(`- ${key}: ${JSON.stringify(value)}`)
    }
  }
  return parts.join("\n")
}

// ============================================================================
// buildSessionRunnerInternals — 主装配入口
// ============================================================================

/**
 * 构造 SessionRunner 内部运行时。
 *
 * Layer 依赖（R）: SessionStore | SessionContextEpoch | SessionRunnerModel | DrizzleDbService |
 * AgentEventBus | SessionSnapshots | SessionHistory（由各子工厂 yield 后聚合）。
 */
export const buildSessionRunnerInternals = (
  config: SessionRunnerConfig,
): Effect.Effect<
  SessionRunnerInternals,
  never,
  | SessionStore
  | SessionContextEpoch
  | SessionRunnerModel
  | DrizzleDbService
  | AgentEventBus
  | SessionSnapshots
  | SessionHistory
> =>
  Effect.gen(function* () {
    // Task P1-16 SubTask 16.1: PreservedSegment 内存 Ref（约束：不修改 DB schema）。
    // 维护当前 session 的保留段标记数组，由 compactIfNeeded 读取。
    // 初始为空（无保留段时，snipCompactIfNeeded 退化为 P0-4 的 extractive 压缩行为）。
    const preservedSegmentsRef = yield* Ref.make<ReadonlyArray<PreservedSegment>>(
      [],
    )

    // 装配各闭包（工厂内部各自 yield 依赖的 Service，R 通道聚合到 buildSessionRunnerInternals）
    const compactIfNeeded = yield* makeCompactIfNeeded(
      config,
      preservedSegmentsRef,
    )
    const toolMaterialization = makeToolMaterialization(config)
    const handlePromotion = yield* makeHandlePromotion()
    const runTurnAttempt = yield* makeRunTurnAttempt(
      config,
      compactIfNeeded,
      toolMaterialization,
      handlePromotion,
    )
    const runSessionLoop = yield* makeRunSessionLoop(config, runTurnAttempt)

    // ── run（对外句柄）────────────────────────────────────────────────
    const run: SessionRunnerInternals["run"] = (opts) =>
      runSessionLoop(
        opts.sessionID,
        opts.force ?? false,
        // per-run goalMode/goal (overrides config defaults; merged in runSessionLoop)
        opts.goalMode,
        opts.goal,
      ).pipe(
        // 兜底：捕获任何逃逸的 defect，映射为 SessionRunnerError
        Effect.catchAllCause((cause) => {
          const failure = Cause.failureOption(cause)
          const e = failure._tag === "Some" ? failure.value : undefined
          const message =
            e instanceof Error ? e.message : "Session run failed"
          return Effect.fail(
            new SessionRunnerError({
              message,
              sessionId: opts.sessionID,
              cause: e,
            }),
          )
        }),
      )

    return { run } as const
  })
