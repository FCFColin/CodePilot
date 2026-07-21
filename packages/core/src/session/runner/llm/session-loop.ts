/**
 * SessionRunner LLM 主循环 + 单轮 Turn 执行（由 llm.ts 拆分；Task 3.3 合并 session-loop + turn-attempt）。
 *
 * 职责：
 * - `makeRunTurnAttempt` 工厂构造 `runTurnAttempt(sessionID, promotion, step)` —
 *   执行一次 provider turn。
 *   步骤：getSession → Epoch.initialize → 处理 promotion → resolve model →
 *   读取 history → 构建 LLM.request（messages + systemPrompt + tools，含 P1-3 ToolSearch 注入）→
 *   compactIfNeeded → snapshots.capture → llm.stream → Stream.runForEach
 *   （text_delta 累积 / tool_call 物化）→ 持久化 assistant + tool results → 返回 TurnOutcome。
 *
 *   控制流错误（ContinueAfterCompaction / ContinueAfterOverflowCompaction）向上抛出，
 *   其余失败统一映射为 SessionRunnerError。
 *
 *   - Effect.uninterruptibleMask 包裹 settle（在 compact.ts），防止工具执行被中断
 *   - FiberSet 管理并发工具物化 fiber；awaitEmpty 等待全部完成（P1-18 修复：空集合立即返回）
 *   - AgentEventBus 发布：每个 AgentEvent + tool_result 同步发布到 bus
 *
 * - `makeRunSessionLoop` 工厂构造 `runSessionLoop(sessionID, force)` —
 *   主循环：`while shouldRun { while needsContinuation { runTurn }; 检查 queue }`。
 *
 *   - 内层 while 处理 continuation（工具调用后继续）；
 *   - 外层 while 检查 queue 是否有 pending 输入。
 *   - ContinueAfterCompaction / ContinueAfterOverflowCompaction 被 catchTags 转为 "continue"。
 *   - maxSteps 防压缩循环导致死循环（P1-19 修复：默认 50）。
 *   - Task P0-7 SubTask 7.3: 启动时 snapshots.restore 中断恢复检查点（失败安全 fallback）。
 *   - 主循环成功结束时发布 turn_end 事件到 bus（触发 AgentLoopService.run 订阅者 Stream 优雅关闭）。
 *
 * 工厂模式：两个工厂均通过 Effect.gen 解析所需 Service（R 通道），返回闭包函数；
 * 闭包内通过闭包变量访问这些 service 以及 config / compactIfNeeded / toolMaterialization /
 * handlePromotion / runTurnAttempt。
 */
import { Cause, Effect, FiberSet, Ref, Stream } from 'effect';
import { DrizzleDbService, type SessionInputRow } from '@codepilot/db';
import type { AgentEvent, ToolCall as AgentToolCall } from '../../../agent/types';
import { AgentEventBus } from '../../../agent/event-bus';
import { makeSessionId, SessionStore } from '../../store';
import { SessionSnapshots, type SessionSnapshot } from '../../snapshot';
import { SessionContextEpoch } from '../../../system-context/epoch';
import type { Snapshot } from '../../../system-context';
import { type Model, SessionRunnerModel } from '../model';
import type { ToolContext, ToolResult, ToolRequirements } from '@codepilot/tool';
import { SessionHistory } from '../../history';
import {
  ContinueAfterCompaction,
  ContinueAfterOverflowCompaction,
  type Promotion,
  type SessionRunnerConfig,
  SessionRunnerError,
  type TurnOutcome,
} from './types';
import type { CompactIfNeededFn, HandlePromotionFn, ToolMaterialization } from './compact';
import { buildAmbientContextSection, getPendingInputs, renderSystemPrompt } from './internals';
import { GOAL_ACHIEVED_MARKER, buildGoalSystemPromptSuffix } from '../../../agent/pipeline';

// ============================================================================
// runTurnAttempt — 单轮 provider turn
// ============================================================================

/** runTurnAttempt 函数类型（与原 llm.ts 内的 runTurnAttempt 签名一致）。 */
export type RunTurnAttemptFn = (
  sessionID: string,
  promotion: Promotion,
  step: number,
  _recoverOverflow?: (sessionID: string, model: Model) => Effect.Effect<boolean, never>,
  /** per-run goalMode（覆盖 config.goalMode；runSessionLoop 透传） */
  goalMode?: boolean,
  /** per-run goal（覆盖 config.goal；runSessionLoop 透传） */
  goal?: string,
) => Effect.Effect<
  TurnOutcome,
  ContinueAfterCompaction | ContinueAfterOverflowCompaction | SessionRunnerError,
  ToolRequirements
>;

/**
 * 构造 runTurnAttempt 闭包。
 *
 * R 通道：SessionStore | SessionContextEpoch | SessionRunnerModel | SessionHistory | SessionSnapshots | AgentEventBus。
 * 闭包捕获：config（provider / toolRegistry / toolSearch / workdir 等）、
 * compactIfNeeded、toolMaterialization、handlePromotion（均由 buildSessionRunnerInternals 装配后注入）。
 *
 * 返回的函数 R 通道为 ToolRequirements（由 config.executeTool 透传，最终由
 * AgentLoopService.run 调用环境提供 SandboxService / PinnedDnsService / McpClientService 等）。
 */
export const makeRunTurnAttempt = (
  config: SessionRunnerConfig,
  compactIfNeeded: CompactIfNeededFn,
  toolMaterialization: ToolMaterialization,
  handlePromotion: HandlePromotionFn,
): Effect.Effect<
  RunTurnAttemptFn,
  never,
  | SessionStore
  | SessionContextEpoch
  | SessionRunnerModel
  | SessionHistory
  | SessionSnapshots
  | AgentEventBus
> =>
  Effect.gen(function* () {
    const store = yield* SessionStore;
    const epoch = yield* SessionContextEpoch;
    const models = yield* SessionRunnerModel;
    const historyService = yield* SessionHistory;
    const snapshots = yield* SessionSnapshots;
    const bus = yield* AgentEventBus;

    const runTurnAttempt: RunTurnAttemptFn = (
      sessionID: string,
      promotion: Promotion,
      step: number,
      _recoverOverflow?: (sessionID: string, model: Model) => Effect.Effect<boolean, never>,
      goalMode?: boolean,
      goal?: string,
    ): Effect.Effect<
      TurnOutcome,
      ContinueAfterCompaction | ContinueAfterOverflowCompaction | SessionRunnerError,
      ToolRequirements
    > =>
      Effect.scoped(
        Effect.gen(function* () {
          // 1. getSession
          const session = yield* store.get(makeSessionId(sessionID)).pipe(
            Effect.catchAllCause((cause) =>
              Effect.fail(
                new SessionRunnerError({
                  message: `getSession failed: ${cause instanceof Error ? cause.message : String(cause)}`,
                  sessionId: sessionID,
                  cause,
                }),
              ),
            ),
          );
          if (!session) {
            return yield* Effect.fail(
              new SessionRunnerError({
                message: `Session not found: ${sessionID}`,
                sessionId: sessionID,
              }),
            );
          }

          // 2 + 3. 加载 SystemContext 并发 → SessionContextEpoch.initialize
          const snapshot: Snapshot = yield* epoch.initialize(sessionID);

          // 4. 处理 promotion（steer 立即提升 / queue FIFO）
          const promoted = yield* handlePromotion(sessionID, promotion);
          const currentStep = promoted > 0 ? 1 : step;

          // 5. resolve model（fromCatalogModel + withVariant）
          const modelId = config.defaultModelId ?? '';
          if (!modelId) {
            return yield* Effect.fail(
              new SessionRunnerError({
                message: 'No model is selected for this session',
                sessionId: sessionID,
              }),
            );
          }
          const baseModel = yield* models.fromCatalogModel(modelId).pipe(
            Effect.mapError((e) =>
              e instanceof Error
                ? new SessionRunnerError({
                    message: e.message,
                    sessionId: sessionID,
                    cause: e,
                  })
                : new SessionRunnerError({
                    message: 'Model resolution failed',
                    sessionId: sessionID,
                    cause: e,
                  }),
            ),
          );
          const model = config.defaultVariant
            ? yield* models.withVariant(baseModel, config.defaultVariant).pipe(
                Effect.mapError(
                  (e) =>
                    new SessionRunnerError({
                      message: e instanceof Error ? e.message : 'Model variant resolution failed',
                      sessionId: sessionID,
                      cause: e,
                    }),
                ),
              )
            : baseModel;

          // 6. SessionHistory.entriesForRunner（P0-4 SubTask 4.3: 独立 history 模块）
          const entries = yield* historyService.entriesForRunner(sessionID);

          // 7. 构建 LLM.request（messages + systemPrompt + tools）
          const messages = entries;
          // goalMode 解析：per-run 参数覆盖 config 默认值
          const effectiveGoalMode = goalMode ?? config.goalMode;
          const effectiveGoal = goal ?? config.goal;
          let systemPrompt = renderSystemPrompt(snapshot);
          // 注入环境上下文 provider（directory/git/diff）—— 误删的 6 个 context
          // provider 现接入 system prompt 装配（file/search/web 按需注册）。
          const ambient = yield* buildAmbientContextSection(config.workdir ?? '');
          if (ambient) systemPrompt = `${systemPrompt}\n\n${ambient}`;
          // goalMode + goal 同时存在时注入 goal 后缀到 system prompt
          // （goalMode=true 但 goal 未设置时不注入，保持原 system prompt）
          if (effectiveGoalMode && effectiveGoal) {
            systemPrompt = systemPrompt + buildGoalSystemPromptSuffix(effectiveGoal);
          }
          const baseTools = config.toolRegistry.formatToolsForLLM();

          // 7a. Task P1-3: ToolSearchService 集成（可选）
          // 若 config.toolSearch 注入，检查 shouldAutoSearch；触发则把 deferred pool 中
          // top-N 相关工具元数据（带 `defer_loading: true` 标记）合并到 tools 数组。
          // 缺失或未触发时保持原行为（baseTools）。
          let tools = baseTools;
          if (config.toolSearch) {
            const search = config.toolSearch.search;
            const deferredTokens = yield* search
              .getTotalEstimatedTokens()
              .pipe(Effect.catchAllCause(() => Effect.succeed(0)));
            const maxTokens = model.contextLimit ?? config.maxSessionTokens ?? 100_000;
            const autoSearch = yield* search
              .shouldAutoSearch(deferredTokens, maxTokens)
              .pipe(Effect.catchAllCause(() => Effect.succeed(false)));
            if (autoSearch && deferredTokens > 0) {
              // 从最近一条 user 消息提取查询关键词（简化：取最后 user message content）
              const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user');
              const query = lastUserMsg?.content ?? '';
              const deferred = yield* search
                .searchTools(query, 10)
                .pipe(Effect.catchAllCause(() => Effect.succeed([] as readonly unknown[])));
              if (deferred.length > 0) {
                // 把 deferred 工具元数据合并到 tools（带 defer_loading 标记）
                const deferredDefs = (
                  deferred as ReadonlyArray<{
                    readonly name: string;
                    readonly description: string;
                    readonly inputSchema?: Record<string, unknown>;
                  }>
                ).map((t) => ({
                  name: t.name,
                  description: t.description,
                  input_schema: t.inputSchema ?? { type: 'object' },
                  defer_loading: true as const,
                }));
                tools = [...baseTools, ...deferredDefs];
                yield* Effect.logDebug(
                  `[SessionRunner] tool_search injected ${deferredDefs.length} deferred tools ` +
                    `(query=${JSON.stringify(query).slice(0, 60)}, deferredTokens=${deferredTokens}, ` +
                    `maxTokens=${maxTokens}, sessionId=${sessionID})`,
                ).pipe(Effect.catchAllCause(() => Effect.void));
              }
            }
          }

          // 8. compactIfNeeded（P0-4 SubTask 4.2: 真实压缩策略；触发则抛 ContinueAfterCompaction）
          const compacted = yield* compactIfNeeded(sessionID, model);
          if (compacted) {
            return yield* Effect.fail(
              new ContinueAfterCompaction({
                sessionId: sessionID,
                message: 'Context compacted; rebuild request from compacted history',
                step: currentStep,
              }),
            );
          }

          // 9. snapshots.capture（P0-4 SubTask 4.1: 真实快照捕获，记录 turn 起始状态）
          yield* snapshots
            .capture(sessionID, currentStep, snapshot.generation.id)
            .pipe(
              Effect.catchAllCause((cause) =>
                Effect.logWarning(
                  `[SessionRunner] snapshots.capture failed (sessionId=${sessionID}, turn=${currentStep})`,
                  cause,
                ),
              ),
            );

          // 10. llm.stream（调用 LLM Provider 流式输出）
          const eventStream = yield* config.provider.stream({
            messages,
            systemPrompt,
            tools,
          });

          // 11 + 12. Stream.runForEach 处理 AgentEvent；tool_call → toolMaterialization.settle
          const accText = yield* Ref.make('');
          const accThinking = yield* Ref.make('');
          const toolCallsAcc: AgentToolCall[] = [];
          const collected = yield* Ref.make<Array<{ call: AgentToolCall; result: ToolResult }>>([]);
          const toolFibers = yield* FiberSet.make<void, never>();
          const assistantMessageId = `msg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

          yield* eventStream.pipe(
            Stream.runForEach((event: AgentEvent) =>
              Effect.gen(function* () {
                // v2-cleanup-activate-v1 阶段 1：每个 AgentEvent 同步发布到 AgentEventBus，
                // 供 AgentLoopService.run 订阅者消费（V2 架构）。发布失败不阻断主流程。
                yield* bus
                  .publish(makeSessionId(sessionID), event)
                  .pipe(
                    Effect.catchAllCause((cause) =>
                      Effect.logWarning(
                        `[SessionRunner] bus.publish failed (sessionId=${sessionID}, eventType=${event.type})`,
                        cause,
                      ),
                    ),
                  );
                switch (event.type) {
                  case 'text_delta':
                    yield* Ref.update(accText, (t) => t + event.text);
                    break;
                  case 'thinking_delta':
                    yield* Ref.update(accThinking, (t) => t + event.text);
                    break;
                  case 'tool_call': {
                    const callId = `tc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
                    const call: AgentToolCall = {
                      id: callId,
                      name: event.name,
                      arguments: event.arguments,
                    };
                    toolCallsAcc.push(call);
                    const def = config.toolRegistry.get(event.name);
                    if (!def) {
                      yield* Ref.update(collected, (rs) => [
                        ...rs,
                        {
                          call,
                          result: {
                            output: `Tool not found: ${event.name}`,
                            isError: true,
                          } as ToolResult,
                        },
                      ]);
                      break;
                    }
                    const ctx: ToolContext = {
                      sessionID,
                      agentID: 'code',
                      messageID: assistantMessageId,
                      toolCallID: callId,
                      // ADR-009: 透传真实 workdir（缺失时工具层回退到 process.cwd()）
                      workdir: config.workdir,
                    };
                    // 12. toolMaterialization.settle（并发物化，FiberSet 管理）
                    yield* toolMaterialization.settle(def, event.arguments, ctx).pipe(
                      Effect.flatMap((result) =>
                        Ref.update(collected, (rs) => [...rs, { call, result }]),
                      ),
                      FiberSet.run(toolFibers),
                    );
                    break;
                  }
                  case 'usage':
                    yield* Effect.logDebug(
                      `[SessionRunner] usage (sessionId=${sessionID}, in=${event.inputTokens}, out=${event.outputTokens})`,
                    );
                    break;
                  case 'error':
                    yield* Effect.logWarning(
                      `[SessionRunner] provider error event (sessionId=${sessionID}): ${event.error}`,
                    );
                    break;
                  case 'tool_result':
                  case 'turn_end':
                  case 'goal_achieved':
                    break;
                }
              }),
            ),
          );

          // 等待全部工具物化 fiber 完成（awaitEmpty 对空集合立即返回，避免 join 的死锁）
          yield* FiberSet.awaitEmpty(toolFibers).pipe(
            Effect.catchAllCause((cause) =>
              Effect.logError(
                `[SessionRunner] tool fiber await failed (sessionId=${sessionID})`,
                cause,
              ),
            ),
          );

          // 持久化 assistant 消息（text + thinking + toolCalls）
          const finalText = yield* Ref.get(accText);
          const finalThinking = yield* Ref.get(accThinking);
          const toolResults = yield* Ref.get(collected);
          yield* store
            .append({
              sessionId: makeSessionId(sessionID),
              role: 'assistant',
              content: finalText,
              thinking: finalThinking || undefined,
              toolCalls: toolCallsAcc,
            })
            .pipe(
              Effect.catchAllCause((cause) =>
                Effect.logError(
                  `[SessionRunner] append(assistant) failed (sessionId=${sessionID})`,
                  cause,
                ),
              ),
            );

          // 持久化 tool results
          for (const { call, result } of toolResults) {
            yield* store
              .append({
                sessionId: makeSessionId(sessionID),
                role: 'tool',
                content: result.output,
                toolResults: [
                  {
                    toolCallId: call.id,
                    name: call.name,
                    content: result.output,
                    success: !result.isError,
                    durationMs: 0,
                  },
                ],
              })
              .pipe(
                Effect.catchAllCause((cause) =>
                  Effect.logError(
                    `[SessionRunner] append(tool result) failed (sessionId=${sessionID}, tool=${call.name})`,
                    cause,
                  ),
                ),
              );
            // v2-cleanup-activate-v1 阶段 1：发布 tool_result 事件到 bus，
            // 供 AgentLoopService.run 订阅者收到工具执行结果。
            yield* bus
              .publish(makeSessionId(sessionID), {
                type: 'tool_result',
                name: call.name,
                result: result.output,
                success: !result.isError,
              } as AgentEvent)
              .pipe(
                Effect.catchAllCause((cause) =>
                  Effect.logWarning(
                    `[SessionRunner] bus.publish(tool_result) failed (sessionId=${sessionID}, tool=${call.name})`,
                    cause,
                  ),
                ),
              );
          }

          // 13. 返回 TurnOutcome
          // - goalMode + goal + 检测到 GOAL_ACHIEVED_MARKER → 发布 goal_achieved 事件并返回 "goal_achieved"
          // - 有工具调用 → continue（goalMode 下也会续行）
          // - 否则 → stop（goalMode 下由 runSessionLoop 强制续行）
          // 注：turn_end 事件由 runSessionLoop 在整个主循环结束时统一发布（非每轮），
          // 避免 continuation 场景下 Stream 被过早关闭。
          if (effectiveGoalMode && effectiveGoal && finalText.includes(GOAL_ACHIEVED_MARKER)) {
            yield* bus
              .publish(makeSessionId(sessionID), {
                type: 'goal_achieved',
                text: finalText,
              } as AgentEvent)
              .pipe(
                Effect.catchAllCause((cause) =>
                  Effect.logWarning(
                    '[SessionRunner] bus.publish(goal_achieved) failed (sessionId=)',
                    cause,
                  ),
                ),
              );
            return 'goal_achieved' as TurnOutcome;
          }
          return toolCallsAcc.length > 0 ? 'continue' : 'stop';
        }).pipe(
          // 控制流错误（ContinueAfter*）透传；其余失败统一映射为 SessionRunnerError
          Effect.catchAllCause(
            (
              cause,
            ): Effect.Effect<
              never,
              ContinueAfterCompaction | ContinueAfterOverflowCompaction | SessionRunnerError,
              never
            > => {
              const failure = Cause.failureOption(cause);
              if (failure._tag === 'Some') {
                const e = failure.value;
                if (
                  e instanceof ContinueAfterCompaction ||
                  e instanceof ContinueAfterOverflowCompaction
                ) {
                  return Effect.fail(e);
                }
              }
              const err = failure._tag === 'Some' ? failure.value : undefined;
              const message = err instanceof Error ? err.message : 'Session turn attempt failed';
              return Effect.fail(
                new SessionRunnerError({
                  message,
                  sessionId: '',
                  cause: err,
                }),
              );
            },
          ),
        ),
      );

    return runTurnAttempt;
  });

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
              yield* bus
                .publish(makeSessionId(sessionID), {
                  type: 'error',
                  error: `maxSteps exceeded (max=${effectiveMaxSteps})`,
                } as AgentEvent)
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
        // v2-cleanup-activate-v1 阶段 1：主循环成功结束时发布 turn_end 事件到 bus，
        // 触发 AgentLoopService.run 订阅者 Stream 优雅关闭。
        // 失败路径由 makeAgentLoopLive 的 catchAll(RunError) 发布 error + turn_end。
        yield* bus
          .publish(makeSessionId(sessionID), { type: 'turn_end' } as AgentEvent)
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
