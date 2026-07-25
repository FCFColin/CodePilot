/**
 * SessionRunner LLM 压缩 + Promotion + 工具物化（由 llm.ts 拆分；Task 3.3 合并 compact + promotion + tool-materialization）。
 *
 * 职责：
 * - `makeCompactIfNeeded` 工厂构造 `compactIfNeeded(sessionID, model)` —
 *   当 context token 超阈值时：
 *   1. 调用 snipCompactIfNeeded（纯函数，在内存数组上 splice）。
 *   2. 若 executed：
 *      a. append compact_boundary 系统消息（SubTask 16.2）。
 *      b. append extractive 摘要 system 消息（与 P0-4 策略一致）。
 *      c. deleteMessagesBefore(boundarySeq) 物理释放早期消息（SubTask 16.3）。
 *   3. 返回 true 触发 ContinueAfterCompaction 控制流（重建请求从压缩后历史开始）。
 *
 *   兼容性：无 preservedSegment 时，snipCompactIfNeeded 的分区结果与 P0-4 partitionForCompaction
 *   等价（保留最后 4 轮），摘要策略一致，行为不破坏 P0-4 契约。
 *
 * - `makeHandlePromotion` 工厂构造 `handlePromotion(sessionID, promotion)` —
 *   处理 promotion（steer 立即提升 / queue FIFO）。
 *   - `steer`: 提升全部 pending steer 输入（立即插队）。
 *   - `queue`: FIFO 提升最早一条 queue 输入；同时仍处理 steer。
 *   - undefined: 不提升。
 *
 * - `makeToolMaterialization` 工厂构造 `toolMaterialization.settle(def, input, ctx)` —
 *   物化一次工具调用：校验 → 执行（restore 包裹，可中断）→ 输出投影 → 截断。
 *
 *   用 Effect.uninterruptibleMask 包裹，确保校验/输出编码不可中断；
 *   execute 用 restore 恢复可中断性（允许长任务被取消）。
 *   ToolError 被捕获并转为 isError=true 的 ToolResult（不让单工具失败中断整轮）。
 *
 * 工厂模式：所有工厂通过 Effect.gen 解析所需 Service（R 通道）或为纯函数工厂（无 Service 依赖），
 * 返回闭包函数；闭包内通过闭包变量访问 store / db / config / preservedSegmentsRef。
 */
import { Cause, Effect, Ref } from 'effect';
import { DrizzleDbService, type SessionInputRow } from '../../../database';
import { makeSessionId, SessionStore, type SessionMessage } from '../../store';
import { snipCompactIfNeeded, type PreservedSegment } from '../../snip-compaction';
import type { Model } from '../model';
import type { ToolContext, ToolDefinition, ToolResult } from '../../../tool-framework';
import type { Promotion, SessionRunnerConfig } from './types';
import { getPendingInputs, markPromoted } from './shared';
import { auditLogEvent } from '../../../telemetry';

// ============================================================================
// compactIfNeeded — 上下文压缩
// ============================================================================

/** compactIfNeeded 函数类型：触发压缩返回 true，否则 false。 */
export type CompactIfNeededFn = (
  sessionID: string,
  model: Model,
) => Effect.Effect<boolean, never, never>;

/**
 * 构造 compactIfNeeded 闭包。
 *
 * R 通道：SessionStore（用于 stats / context / append / deleteMessagesBefore）。
 * 闭包捕获：config（maxSessionTokens 阈值）、preservedSegmentsRef（保留段标记）。
 */
export const makeCompactIfNeeded = (
  config: SessionRunnerConfig,
  preservedSegmentsRef: Ref.Ref<ReadonlyArray<PreservedSegment>>,
): Effect.Effect<CompactIfNeededFn, never, SessionStore> =>
  Effect.gen(function* () {
    const store = yield* SessionStore;

    return (sessionID: string, model: Model): Effect.Effect<boolean, never, never> =>
      Effect.gen(function* () {
        const threshold = config.maxSessionTokens ?? model.contextLimit ?? 100_000;
        const stats = yield* store
          .stats(makeSessionId(sessionID))
          .pipe(
            Effect.catchAllCause(() =>
              Effect.succeed({ totalTokens: 0, messageCount: 0 } as const),
            ),
          );
        if (stats.totalTokens <= threshold) return false;

        // 读取 history 与 preservedSegment
        const messages = yield* store
          .context(makeSessionId(sessionID))
          .pipe(Effect.catchAllCause(() => Effect.succeed([] as ReadonlyArray<SessionMessage>)));
        const preservedSegments = yield* Ref.get(preservedSegmentsRef);

        // Task P1-16: 调用 snipCompactIfNeeded（纯函数 splice）
        const snipResult = yield* snipCompactIfNeeded(
          messages,
          stats.totalTokens,
          threshold,
          4,
          preservedSegments,
        );
        if (!snipResult.executed || snipResult.boundarySeq === null) return false;

        // SubTask 16.2: append compact_boundary 系统消息标记
        if (snipResult.boundaryMessage) {
          yield* store
            .append({
              sessionId: makeSessionId(sessionID),
              role: 'system',
              content: snipResult.boundaryMessage,
            })
            .pipe(
              Effect.catchAllCause((cause) =>
                Effect.logError(
                  `[SessionRunner] snip compaction append(boundary) failed (sessionId=${sessionID})`,
                  cause,
                ),
              ),
            );
        }

        // append extractive 摘要（与 P0-4 策略一致）
        if (snipResult.summaryContent) {
          yield* store
            .append({
              sessionId: makeSessionId(sessionID),
              role: 'system',
              content: snipResult.summaryContent,
            })
            .pipe(
              Effect.catchAllCause((cause) =>
                Effect.logError(
                  `[SessionRunner] snip compaction append(summary) failed (sessionId=${sessionID})`,
                  cause,
                ),
              ),
            );
        }

        // SubTask 16.3: 物理释放被压缩的早期消息（deleteMessagesBefore）
        const deleted = yield* store
          .deleteMessagesBefore(makeSessionId(sessionID), snipResult.boundarySeq)
          .pipe(
            Effect.catchAllCause((cause) =>
              Effect.logError(
                `[SessionRunner] snip compaction deleteMessagesBefore failed (sessionId=${sessionID}, boundarySeq=${snipResult.boundarySeq})`,
                cause,
              ).pipe(Effect.andThen(Effect.succeed(0))),
            ),
          );

        yield* Effect.logInfo(
          `[SessionRunner] snip compaction applied (sessionId=${sessionID}, boundarySeq=${snipResult.boundarySeq}, deleted=${deleted}, tokensFreed≈${snipResult.tokensFreed}, preserved=${preservedSegments.length})`,
        );
        // P1-A-1: 上下文压缩审计日志 (strategy / before_tokens / after_tokens)
        yield* auditLogEvent({
          type: 'context.compact',
          eventTag: 'context.compact',
          sessionId: sessionID,
          compactStrategy: 'snip',
          beforeTokens: stats.totalTokens,
          afterTokens: stats.totalTokens - (snipResult.tokensFreed ?? 0),
        });
        return true;
      });
  });

// ============================================================================
// handlePromotion — Steer/Queue 输入提升
// ============================================================================

/** handlePromotion 函数类型：返回提升的输入条数。 */
export type HandlePromotionFn = (
  sessionID: string,
  promotion: Promotion,
) => Effect.Effect<number, never, never>;

/**
 * 构造 handlePromotion 闭包。
 *
 * R 通道：SessionStore（append 提升的输入）| DrizzleDbService（db 用于 getPendingInputs / markPromoted）。
 */
export const makeHandlePromotion = (): Effect.Effect<
  HandlePromotionFn,
  never,
  SessionStore | DrizzleDbService
> =>
  Effect.gen(function* () {
    const store = yield* SessionStore;
    const dbService = yield* DrizzleDbService;
    const db = dbService.db;

    return (sessionID: string, promotion: Promotion): Effect.Effect<number, never, never> =>
      Effect.gen(function* () {
        if (!promotion) return 0;
        const pending = yield* getPendingInputs(db, sessionID).pipe(
          Effect.catchAllCause(() => Effect.succeed([] as SessionInputRow[])),
        );
        let promoted = 0;
        if (promotion === 'queue') {
          // FIFO：提升最早一条 queue 输入
          const nextQueue = pending.find((p) => p.inputType === 'queue');
          if (nextQueue) {
            yield* markPromoted(db, nextQueue.id).pipe(
              Effect.catchAllCause((cause) =>
                Effect.logError(
                  `[SessionRunner] markPromoted(queue) failed (id=${nextQueue.id})`,
                  cause,
                ),
              ),
            );
            yield* store
              .append({
                sessionId: makeSessionId(sessionID),
                role: 'user',
                content: nextQueue.content,
              })
              .pipe(
                Effect.catchAllCause((cause) =>
                  Effect.logError(
                    `[SessionRunner] append(queue promotion) failed (sessionId=${sessionID})`,
                    cause,
                  ),
                ),
              );
            promoted++;
          }
        }
        // steer：提升全部 pending steer（queue 与 steer 都会处理 steer）
        for (const p of pending) {
          if (p.inputType !== 'steer') continue;
          yield* markPromoted(db, p.id).pipe(
            Effect.catchAllCause((cause) =>
              Effect.logError(`[SessionRunner] markPromoted(steer) failed (id=${p.id})`, cause),
            ),
          );
          yield* store
            .append({
              sessionId: makeSessionId(sessionID),
              role: 'user',
              content: p.content,
            })
            .pipe(
              Effect.catchAllCause((cause) =>
                Effect.logError(
                  `[SessionRunner] append(steer promotion) failed (sessionId=${sessionID})`,
                  cause,
                ),
              ),
            );
          promoted++;
        }
        return promoted;
      });
  });

// ============================================================================
// toolMaterialization — 工具调用物化
// ============================================================================

/** 工具物化句柄（结构同原 llm.ts 内的 toolMaterialization 对象）。 */
export interface ToolMaterialization {
  readonly settle: (
    def: ToolDefinition,
    input: unknown,
    ctx: ToolContext,
  ) => Effect.Effect<ToolResult, never, unknown>;
}

/**
 * 构造 toolMaterialization 闭包对象。
 *
 * 闭包捕获：config（executeTool 闭包，R=ToolRequirements 由调用方环境提供）。
 * settle 的 R 通道声明为 unknown（与原 llm.ts 一致），实际 ToolRequirements
 * 由 runTurnAttempt 的 R 通道透传到 AgentLoopService.run 调用环境。
 */
export const makeToolMaterialization = (config: SessionRunnerConfig): ToolMaterialization => ({
  settle: (
    def: ToolDefinition,
    input: unknown,
    ctx: ToolContext,
  ): Effect.Effect<ToolResult, never, unknown> =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        // 1. 校验输入（def.validateInput，失败则返回 isError 结果）
        if (def.validateInput) {
          const v = yield* def
            .validateInput(input, ctx)
            .pipe(Effect.catchAllCause(() => Effect.succeed({ result: true } as const)));
          if (!v.result) {
            return {
              output: `Tool validation failed: ${v.message}`,
              isError: true,
            } as ToolResult;
          }
        }
        // 2. 执行（restore 围绕 execute，使其可中断）
        const result = yield* restore(config.executeTool(def, input, ctx)).pipe(
          Effect.catchAllCause((cause) => {
            const failure = Cause.failureOption(cause);
            const failureErr: unknown = failure._tag === 'Some' ? failure.value : null;
            const msg = failureErr instanceof Error ? failureErr.message : 'Tool execution failed';
            return Effect.succeed({
              output: `[ToolMaterialization] ${def.name} failed: ${msg}`,
              isError: true,
            } as ToolResult);
          }),
        );
        // 3. toModelOutput 投影 + 截断（输出超长时截断，写入 Managed File 在 Task 5 接入）
        const maxChars = def.maxResultSizeChars ?? 30_000;
        let output = result.output;
        if (output.length > maxChars) {
          output =
            output.slice(0, maxChars) +
            `\n[... output truncated, original ${result.output.length} chars ...]`;
        }
        return { ...result, output };
      }),
    ),
});
