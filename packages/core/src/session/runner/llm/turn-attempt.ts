/**
 * runTurnAttempt — 单轮 provider turn 执行。
 *
 * 从 session-loop.ts 拆分（codebase-slim-v3 Phase 6 Task 6.1）。
 * 主循环 runSessionLoop 留在 session-loop.ts。
 *
 * 职责：执行一次 provider turn。
 * 步骤：getSession → Epoch.initialize → 处理 promotion → resolve model →
 * 读取 history → 构建 LLM.request（messages + systemPrompt + tools，含 P1-3 ToolSearch 注入）→
 * compactIfNeeded → snapshots.capture → llm.stream → Stream.runForEach
 * （text_delta 累积 / tool_call 物化）→ 持久化 assistant + tool results → 返回 TurnOutcome。
 *
 * 控制流错误（ContinueAfterCompaction / ContinueAfterOverflowCompaction）向上抛出，
 * 其余失败统一映射为 SessionRunnerError。
 *
 * - Effect.uninterruptibleMask 包裹 settle（在 compact.ts），防止工具执行被中断
 * - FiberSet 管理并发工具物化 fiber；awaitEmpty 等待全部完成（P1-18 修复：空集合立即返回）
 * - AgentEventBus 发布：每个 AgentEvent + tool_result 同步发布到 bus
 *
 * 工厂模式：通过 Effect.gen 解析所需 Service（R 通道），返回闭包函数；
 * 闭包内通过闭包变量访问这些 service 以及 config / compactIfNeeded / toolMaterialization /
 * handlePromotion。
 */
import { Cause, Effect, FiberSet, Ref, Stream } from 'effect';
import {
  type AgentEvent,
  type ToolCall as AgentToolCall,
} from '../../../agent/types';
import { AgentEventBus } from '../../../agent/event-bus';
import { makeSessionId, SessionStore } from '../../store';
import { SessionSnapshots } from '../../snapshot';
import { SessionContextEpoch } from '../../../memory/system-context/epoch';
import type { Snapshot } from '../../../memory/system-context';
import { type Model, SessionRunnerModel } from '../model';
import type { ToolContext, ToolResult, ToolRequirements } from '../../../tool-framework';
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
import { buildAmbientContextSection, renderSystemPrompt } from './shared';
import { GOAL_ACHIEVED_MARKER, buildGoalSystemPromptSuffix } from '../../../agent/pipeline';
import { auditLogEvent } from '../../../telemetry';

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
                yield* Effect.logDebug(
                  `[SessionRunner] tool_search found ${deferred.length} deferred tools but lazy loading is not implemented yet; skipping injection ` +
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
          const llmStart = Date.now();
          const usageAcc = yield* Ref.make({ input: 0, output: 0 });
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
                // P0-A: publish 内部按 event._tag 路由（critical → bounded 背压，best-effort → dropping）。
                const publishEffect = bus.publish(makeSessionId(sessionID), event);
                yield* publishEffect.pipe(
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
                    // 优先使用 LLM 返回的原始 tool call id；缺失时 fallback 到本地生成
                    const callId = event.id || `tc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
                    const call: AgentToolCall = {
                      id: callId,
                      name: event.name,
                      arguments: event.arguments,
                    };
                    toolCallsAcc.push(call);
                    const def = config.toolRegistry.get(event.name);
                    if (!def) {
                      const available = config.toolRegistry.list().map((t) => t.name).join(', ');
                      // 加引号暴露空字符串 name，便于诊断 SSE 解析中 function.name 丢失问题
                      yield* Ref.update(collected, (rs) => [
                        ...rs,
                        {
                          call,
                          result: {
                            output: `Tool not found: "${event.name}". Available tools: ${available}`,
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
                    yield* Ref.update(usageAcc, (u) => ({
                      input: u.input + (event.inputTokens ?? 0),
                      output: u.output + (event.outputTokens ?? 0),
                    }));
                    yield* Effect.logDebug(
                      `[SessionRunner] usage (sessionId=${sessionID}, in=${event.inputTokens}, out=${event.outputTokens})`,
                    );
                    // P1-A-1: usage 事件审计日志 (tokens)
                    yield* auditLogEvent({
                      type: 'llm.usage',
                      eventTag: 'llm.usage',
                      sessionId: sessionID,
                      model: model.id,
                      provider: model.provider,
                      inputTokens: event.inputTokens,
                      outputTokens: event.outputTokens,
                    });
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

          // P1-A-1: LLM 调用审计日志 (model / provider / latency / tokens)
          {
            const usageFinal = yield* Ref.get(usageAcc);
            yield* auditLogEvent({
              type: 'llm.call',
              eventTag: 'llm.call',
              sessionId: sessionID,
              model: model.id,
              provider: model.provider,
              inputTokens: usageFinal.input,
              outputTokens: usageFinal.output,
              latencyMs: Date.now() - llmStart,
              result: 'success',
            });
          }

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
            // P0-A: tool_result 为 critical 事件，publish 内部路由到 critical 队列（bounded 背压，不丢弃）。
            yield* bus
              .publish(makeSessionId(sessionID), {
                type: 'tool_result',
                name: call.name,
                result: result.output,
                success: !result.isError,
              })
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
            // P0-A: goal_achieved 为 critical 事件，publish 内部路由到 critical 队列（bounded 背压，不丢弃）。
            yield* bus
              .publish(makeSessionId(sessionID), {
                type: 'goal_achieved',
                text: finalText,
              })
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
