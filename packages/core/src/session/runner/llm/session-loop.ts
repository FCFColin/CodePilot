/**
 * runSessionLoop — 主循环。
 *
 * 从原 session-loop.ts 拆分（codebase-slim-v3 Phase 6 Task 6.1）。
 * 单轮 turn 执行（runTurnAttempt）已拆至 turn-attempt.ts，此处 re-export 保持向后兼容。
 *
 * 职责：主循环 `while shouldRun { while needsContinuation { runTurn }; 检查 queue }`。
 *
 * - 内层 while 处理 continuation（工具调用后继续）；
 * - 外层 while 检查 queue 是否有 pending 输入。
 * - ContinueAfterCompaction / ContinueAfterOverflowCompaction 被 catchTags 转为 "continue"。
 * - maxSteps 防压缩循环导致死循环（P1-19 修复：默认 50）。
 * - Task P0-7 SubTask 7.3: 启动时 snapshots.restore 中断恢复检查点（失败安全 fallback）。
 * - 主循环成功结束时发布 turn_end 事件到 bus（触发 AgentLoopService.run 订阅者 Stream 优雅关闭）。
 */
import { Effect } from 'effect';
import { DrizzleDbService, type SessionInputRow } from '../../../database';
import { AgentEventBus } from '../../../agent/event-bus';
import { makeSessionId } from '../../store';
import { SessionSnapshots, type SessionSnapshot } from '../../snapshot';
import type { ToolRequirements } from '../../../tool-framework';
import {
  ContinueAfterCompaction,
  ContinueAfterOverflowCompaction,
  type Promotion,
  type SessionRunnerConfig,
  SessionRunnerError,
  type TurnOutcome,
} from './types';
import { getPendingInputs } from './shared';
import { auditLogEvent } from '../../../telemetry';
// re-export turn-attempt 以保持 `import { makeRunTurnAttempt } from "./session-loop"` 调用方零改动
export { makeRunTurnAttempt, type RunTurnAttemptFn } from './turn-attempt';
import type { RunTurnAttemptFn } from './turn-attempt';

// ============================================================================
// runSessionLoop — 主循环
// ============================================================================

/** runSessionLoop 函数类型。 */
export type RunSessionLoopFn = (
  sessionID: string,
  force: boolean,
  goalMode?: boolean,
  goal?: string,
) => Effect.Effect<void, SessionRunnerError, ToolRequirements>;

/**
 * 构造 runSessionLoop 闭包。
 *
 * R 通道：SessionSnapshots（restore 中断恢复）| DrizzleDbService（db 用于 getPendingInputs）| AgentEventBus（发布 turn_end）。
 * 闭包捕获：config（maxSteps）、runTurnAttempt（由 makeRunTurnAttempt 装配后注入）。
 *
 * 返回的函数 R 通道为 ToolRequirements（由 runTurnAttempt 透传）。
 */
export const makeRunSessionLoop = (
  config: SessionRunnerConfig,
  runTurnAttempt: RunTurnAttemptFn,
): Effect.Effect<RunSessionLoopFn, never, SessionSnapshots | DrizzleDbService | AgentEventBus> =>
  Effect.gen(function* () {
    const snapshots = yield* SessionSnapshots;
    const dbService = yield* DrizzleDbService;
    const db = dbService.db;
    const bus = yield* AgentEventBus;

    return (
      sessionID: string,
      force: boolean,
      goalMode?: boolean,
      goal?: string,
    ): Effect.Effect<void, SessionRunnerError, ToolRequirements> =>
      Effect.gen(function* () {
        const maxSteps = config.maxSteps ?? 50;
        // goalMode 解析：per-run opts 覆盖 config 默认值
        const effectiveGoalMode = goalMode ?? config.goalMode;
        const effectiveGoal = goal ?? config.goal;
        // goalMode 时豁免用户配置的 maxIterations（maxSteps）：使用更高硬上限避免死循环
        // 但仍保留上限以防止 marker 永不出现时的死循环
        const effectiveMaxSteps = effectiveGoalMode ? Math.max(maxSteps, 100) : maxSteps;

        // Task P0-7 SubTask 7.3: 中断恢复检查点
        // 启动时检查是否存在快照可恢复（失败安全：restore 失败 fallback 到新会话 + log warning）。
        // 恢复时不重放已完成的工具调用（history 由 SessionStore 持久化，snapshot 仅作检测点与冗余备份）。
        // 并发安全：restore 为 read-only，同 session 多次 run 返回相同结果。
        const restoredSnapshot: SessionSnapshot | null = yield* snapshots
          .restore(sessionID)
          .pipe(
            Effect.catchAllCause((cause) =>
              Effect.logWarning(
                `[SessionRunner] snapshots.restore failed (sessionId=${sessionID}); fallback to new session`,
                cause,
              ).pipe(Effect.andThen(Effect.succeed(null))),
            ),
          );
        if (restoredSnapshot) {
          yield* Effect.logInfo(
            `[SessionRunner] resumed from snapshot (sessionId=${sessionID}, turnId=${restoredSnapshot.turnId}, epochId=${restoredSnapshot.epochId}, historyLen=${restoredSnapshot.history.length})`,
          );
        }

        // 初始 pending 检查
        const initialPending = yield* getPendingInputs(db, sessionID).pipe(
          Effect.catchAllCause(() => Effect.succeed([] as SessionInputRow[])),
        );
        const hasSteer = initialPending.some((p) => p.inputType === 'steer');
        const hasQueue = !hasSteer && initialPending.some((p) => p.inputType === 'queue');
        if (!force && !hasSteer && !hasQueue) return;

        let promotion: Promotion = hasSteer ? 'steer' : hasQueue ? 'queue' : undefined;
        let shouldRun = force || hasSteer || hasQueue;

        while (shouldRun) {
          let needsContinuation = true;
          let step = 1;
          while (needsContinuation) {
            if (step > effectiveMaxSteps) {
              yield* Effect.logWarning(
                `[SessionRunner] maxSteps exceeded (sessionId=${sessionID}, max=${effectiveMaxSteps}); stopping`,
              );
              // P0-A: error 为 critical 事件，publish 内部路由到 critical 队列（bounded 背压，不丢弃）。
              yield* bus
                .publish(makeSessionId(sessionID), {
                  type: 'error',
                  error: `maxSteps exceeded (max=${effectiveMaxSteps})`,
                })
                .pipe(
                  Effect.catchAllCause((cause) =>
                    Effect.logWarning(`[SessionRunner] bus.publish(error) failed`, cause),
                  ),
                );
              needsContinuation = false;
              break;
            }
            const outcome = yield* runTurnAttempt(
              sessionID,
              promotion,
              step,
              undefined,
              effectiveGoalMode,
              effectiveGoal,
            ).pipe(
              Effect.catchTags({
                ContinueAfterCompaction: () => Effect.succeed('continue' as TurnOutcome),
                ContinueAfterOverflowCompaction: () => Effect.succeed('continue' as TurnOutcome),
              }),
            );
            if (outcome === 'goal_achieved') {
              // goalMode marker detected (goal_achieved event already published by runTurnAttempt)
              needsContinuation = false;
            } else {
              needsContinuation = outcome === 'continue';
              // goalMode + goal + 无 marker + 无工具调用 → 强制续行（持续工作直到目标完成）
              if (!needsContinuation && effectiveGoalMode && effectiveGoal) {
                needsContinuation = true;
              }
            }
            step = step + 1;
            promotion = 'steer'; // continuation 轮检查新的 steer
            // 无 continuation 时，检查是否有新 steer 待提升
            if (!needsContinuation) {
              const newPending = yield* getPendingInputs(db, sessionID).pipe(
                Effect.catchAllCause(() => Effect.succeed([] as SessionInputRow[])),
              );
              needsContinuation = newPending.some((p) => p.inputType === 'steer');
            }
          }
          // 检查 queue 是否有 pending 输入
          const queuePending = yield* getPendingInputs(db, sessionID).pipe(
            Effect.catchAllCause(() => Effect.succeed([] as SessionInputRow[])),
          );
          shouldRun = queuePending.some((p) => p.inputType === 'queue');
          promotion = shouldRun ? 'queue' : undefined;
        }
        // P1-A-4: session 结束时检查 best-effort 事件 drop 计数，>0 写 WARN 审计日志
        const dropCount = yield* bus
          .getDropCount(makeSessionId(sessionID))
          .pipe(Effect.catchAllCause(() => Effect.succeed(0)));
        if (dropCount > 0) {
          yield* auditLogEvent({
            type: 'eventbus.dropped',
            eventTag: 'eventbus.dropped',
            level: 'warn',
            sessionId: sessionID,
            details: { dropCount },
            result: 'dropped',
          });
        }
        // v2-cleanup-activate-v1 阶段 1：主循环成功结束时发布 turn_end 事件到 bus，
        // 触发 AgentLoopService.run 订阅者 Stream 优雅关闭。
        // 失败路径由 makeAgentLoopLive 的 catchAll(RunError) 发布 error + turn_end。
        // P0-A: turn_end 为 critical 事件，publish 内部路由到 critical 队列（bounded 背压，不丢弃）。
        yield* bus
          .publish(makeSessionId(sessionID), { type: 'turn_end' })
          .pipe(
            Effect.catchAllCause((cause) =>
              Effect.logWarning(
                `[SessionRunner] bus.publish(turn_end) failed (sessionId=${sessionID})`,
                cause,
              ),
            ),
          );
      });
  });
