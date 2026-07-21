/**
 * AgentLoopService — Agent 核心循环（Effect Stream 驱动）。
 *
 * P0-4: V2 SessionRunner 为唯一生产路径。makeAgentLoopLive 的 run 方法委托
 * SessionRunner.run（V2 durable Session 主循环），通过 AgentEventBus 桥接
 * SessionRunner 事件 → Stream。V1 loopIteration 代码已移除。
 * V1 公开 API（run）保留向后兼容（返回 Stream<AgentEvent> 供 UI 消费）。
 *
 * - 用 Context.Tag + Service 模式
 * - 用 Effect.gen 组织副作用
 * - 用 Stream 驱动流式输出（text_delta / tool_call / tool_result / ...）
 * - 用 Effect.catchAll / Effect.catchAllCause 处理错误
 */
import { Cause, Context, Effect, Layer, Stream } from 'effect';
import {
  type AgentEvent,
  type AgentModeName,
  type AgentRequest,
  type AgentLoopError,
  type ToolCall,
  type UICallback,
  AgentEvent as Ev,
} from './types';
import {
  ToolExecutorService,
  type ToolRequirements,
  type ToolDefinition,
  type ToolResult,
} from '@codepilot/tool';
import { UserInputSanitizer } from './pipeline';
import { SessionStore, makeSessionId } from '../session/store';
import { AgentEventBus } from './event-bus';
import { setRequestId, TelemetryService } from '../telemetry';
import { DrizzleDbService } from '@codepilot/db';
// V2 SessionRunner 依赖（v2-cleanup-activate-v1 阶段 1：makeAgentLoopLive 委托 SessionRunner）
import {
  SessionRunner,
  RunError,
  makeSessionRunnerLive,
  type SessionRunnerConfig,
  type SessionRunnerLLM,
  type SessionRunnerToolRegistry,
} from '../session/runner';
// P0-4 SubTask 4.5: 替换 SessionRunnerModelTestLive 为真实 model registry（BUILTIN_MODELS catalog）
import { makeSessionRunnerModelLive, catalogFromBuiltinModels } from '../session/runner/model';
import { listBuiltinModels } from '../models/registry';
// P0-4 SubTask 4.1/4.3: 提供 SessionSnapshotsPersistentLive + SessionHistoryLive
import { SessionSnapshotsPersistentLive } from '../session/snapshot';
import { SessionHistoryLive } from '../session/history';
import { SessionContextEpochLive } from '../system-context/epoch';
// Task P1-3: ToolSearchService（可选注入，通过 serviceOption 解析）
import { ToolSearchService, type ToolSearchServiceInterface } from '../tools/tool-search';
// Task P1-17: StopHooksService（独立阶段，与 HookEvent.TurnEnd 并存）
import { StopHooksService, StopHooksServiceLive, type StopHookContext } from '../hook/stop-hooks';

// ============================================================================
// 外部依赖接口
// ============================================================================

/**
 * Provider 类型别名 — V2 迁移后统一为 SessionRunnerLLM（P2-3）。
 *
 * 原独立 Provider interface（stream 返回 Effect<Stream<AgentEvent>, AgentLoopError>）
 * 已删除：adaptLLMProvider 双重适配链由 adaptLLMClientToRunner 直接映射替代，
 * 错误通道从 AgentLoopError 收窄为 never（V2 LLMError 内联为 AgentEvent.error 事件）。
 *
 * 保留 Provider 别名供渐进式迁移：测试 mock 与 subagent 可继续引用 Provider 名称，
 * 语义等价 SessionRunnerLLM。
 */
export type Provider = SessionRunnerLLM;

/**
 * 工具注册表类型别名 — 委托到 V2 SessionRunnerToolRegistry。
 *
 * Task 1.9: 删除 loop.ts 内部 ToolRegistry interface（与 tool 包的 ToolRegistryService 不同），
 * 替换为 V2 等价类型 SessionRunnerToolRegistry 的别名。结构等价（get / list /
 * filterByPolicy / formatToolsForLLM），保留 ToolRegistry 名称用于 AgentLoopConfig
 * 与测试 mock 的类型引用，避免大规模重命名。
 */
export type ToolRegistry = SessionRunnerToolRegistry;

// Re-export canonical ToolDefinition from @codepilot/tool
export type { ToolDefinition } from '@codepilot/tool';

// ============================================================================
// AgentLoopConfig
// ============================================================================

/** AgentLoop 的配置。 */
export interface AgentLoopConfig {
  readonly provider: Provider;
  readonly toolRegistry: ToolRegistry;
  readonly uiCallback?: UICallback;
  readonly maxToolCallsPerTurn?: number;
  readonly maxIterations?: number;
  readonly maxSessionTokens?: number;
  readonly defaultMode?: AgentModeName;
  readonly systemPrompt?: string;
  /** 指定使用哪个 Agent 定义。默认 "code"。 */
  readonly agentId?: string;
  /**
   * 工作目录（ADR-009: 透传到 ToolContext.workdir，避免 streaming-tool-executor
   * 与 v2-bridge 回退到 process.cwd() 破坏 V2 Location 语义）。
   * 缺失时工具层回退到 process.cwd()（保留 TODO 注释）。
   */
  readonly workdir?: string;
  /** 自动模式：跳过所有权限检查（对应 Claude Code 的 --dangerously-skip-permissions）。 */
  readonly autoMode?: boolean;
  /** 是否启用自动压缩（默认 true）。 */
  readonly enableCompaction?: boolean;
  /** 是否启用 Hooks（默认 true）。 */
  readonly enableHooks?: boolean;
  /**
   * Task P1-17: 是否启用 Stop Hooks（默认 true）。
   *
   * Stop Hooks 是独立阶段（stop_pre_sample / stop_post_sample / stop_final），
   * 与 HookEvent.TurnEnd 并存。stop_pre_sample 可返回 shouldContinue=true 中断停止。
   * stop_post_sample 可注入 progress/attachment 消息。
   */
  readonly enableStopHooks?: boolean;
  /** Headless 模式：不触发 UI callback，输出到 stdout。 */
  readonly headless?: boolean;
  /** 输出格式（headless 模式下使用）。 */
  readonly outputFormat?: 'text' | 'json' | 'stream-json';
  /** v2-cleanup-activate-v1 阶段 1：默认模型 ID（供 SessionRunner 模型解析）。 */
  readonly modelId?: string;
  /** v2-cleanup-activate-v1 阶段 1：默认模型变体（供 SessionRunner variant 解析）。 */
  readonly modelVariant?: string;
  /**
   * Task P1-3: 可选 ToolSearchService 句柄。
   *
   * 注入后 SessionRunner 在 prompt 准备阶段调用 shouldAutoSearch，触发时把
   * deferred pool 中 top-N 相关工具元数据合并到 LLM request 的 tools 数组。
   * 缺失则保持原行为（全部工具 upfront 注入）。
   *
   * 调用方通常通过 Effect.serviceOption(ToolSearchService) 解析后注入；
   * 也可以显式构造 ToolSearchLive 后注入（用于测试或独立装配）。
   *
   * 注：类型为 ToolSearchServiceInterface（非 Tag 本身），否则 TS 无法解析方法签名。
   */
  readonly toolSearch?: ToolSearchServiceInterface;
  /**
   * Goal Mode 默认配置（可被 AgentRequest.goalMode per-run 覆盖）。
   * - goalMode=true 时启用目标驱动循环（持续多轮直到 GOAL_ACHIEVED_MARKER）。
   * - goal 为目标描述，由 buildGoalSystemPromptSuffix 注入 system prompt。
   */
  readonly goalMode?: boolean;
  readonly goal?: string;
}

// ============================================================================
// AgentLoopService
// ============================================================================

/** AgentLoopService 服务接口。 */
export interface AgentLoopServiceInterface {
  /**
   * 执行一次 Agent 循环，返回 AgentEvent 流。
   *
   * P0-4: V2 SessionRunner 为唯一内部实现。run 方法内部通过 AgentEventBus
   * 桥接 SessionRunner 事件 → Stream（V2 架构：Runner → bus → Stream）。
   * V1 公开 API 保留向后兼容（返回 Stream<AgentEvent> 供 UI 消费）。
   *
   * 流以 `turn_end` 事件结束；若中途出错，会先 emit `error` 事件再结束。
   *
   * 事件总线：
   * - 若环境含 `AgentEventBus`，run 通过 `Stream.tap` 发布每个 AgentEvent 到 bus
   * - 若环境不含 `AgentEventBus`，跳过发布（向后兼容）
   * - publish 失败不阻断主流程（catchAllCause 静默降级）
   */
  readonly run: (
    req: AgentRequest,
  ) => Effect.Effect<
    Stream.Stream<AgentEvent, never, ToolRequirements>,
    never,
    SessionStore | AgentEventBus | ToolRequirements
  >;

  /**
   * V2 入口 — 委托 SessionRunner 执行 durable Session 主循环。
   *
   * 与 V1 run 的区别：
   * - V2 基于 SessionRunner 的 durable continuation 模型（drain pending input →
   *   runTurnAttempt 循环 → 检查 queue promotion），而非单次 userInput → stream。
   * - V2 接受 sessionID（已有 session）而非 userInput（新建消息）；输入通过
   *   session_input inbox 异步投递（steer / queue promotion）。
   * - V2 返回 `Effect<void, RunError>`（无 Stream，事件通过 AgentEventBus 发布）。
   * - V2 依赖 SessionRunner Service（通过 Context.Tag 注入，调用时解析）；
   *   ToolRequirements 流经 R 通道（由调用环境提供安全 Service）。
   *
   * - force=true: 即使无 pending 输入也执行一次 provider 尝试。
   * - force=false: 仅当有 pending steer/queue 输入时才运行。
   */
  readonly runV2?: (opts: {
    readonly sessionID: string;
    readonly force?: boolean;
  }) => Effect.Effect<void, RunError, SessionRunner | ToolRequirements>;
}

export class AgentLoopService extends Context.Tag('AgentLoopService')<
  AgentLoopService,
  AgentLoopServiceInterface
>() {}

// ============================================================================
// 辅助函数 — UI dispatch
// ============================================================================

/**
 * 创建 UI callback 透传 Stream.tap。
 * 用 switch(ev.type) 替代 dispatch Record，让 TS 基于 discriminated union 自动 narrow。
 */
const makeUiDispatch =
  (cb: UICallback) =>
  <E, R>(stream: Stream.Stream<AgentEvent, E, R>): Stream.Stream<AgentEvent, E, R> =>
    Stream.tap(stream, (event) =>
      Effect.sync(() => {
        try {
          switch (event.type) {
            case 'text_delta':
              cb.onTextDelta(event.text);
              break;
            case 'thinking_delta':
              cb.onThinkingDelta(event.text);
              break;
            case 'tool_call':
              cb.onToolCall(event.name, event.arguments);
              break;
            case 'tool_result':
              cb.onToolResult(event.name, event.result, event.success);
              break;
            case 'usage':
              cb.onUsage(event.inputTokens, event.outputTokens);
              break;
            case 'error':
              cb.onError(event.error);
              break;
            case 'turn_end':
              cb.onTurnEnd();
              break;
            case 'goal_achieved':
              break;
          }
        } catch (e) {
          Effect.runSync(
            Effect.logError(`[AgentLoop] UI callback 执行失败 (eventType=${event.type})`, e),
          );
        }
      }),
    );

// ============================================================================
// AgentLoop Live Layer 构造器（v2-cleanup-activate-v1 阶段 1：V1 入口委托 V2 SessionRunner）
// ============================================================================
//
// 设计变更（v2-cleanup-activate-v1）：
// - makeAgentLoopLive 的 run 方法不再复制粘贴 V1 loopIteration 实现，
//   而是委托 SessionRunner.run（V2 durable Session 主循环）。
// - makeAgentLoopLiveV2 已移除，逻辑合并进 makeAgentLoopLive。
// - V2 依赖（SessionRunnerModel / SessionContextEpoch）由 makeAgentLoopLive 内部提供，
//   调用方仅需提供 SessionStore / AgentEventBus。
// - AgentLoopService.run 接口签名保留（返回 Stream<AgentEvent>）。
//
// 桥接架构（V2 架构：SessionRunner → bus → Stream）：
// 1. run 方法：sanitize 输入 → append 用户消息 → register bus queue → fork SessionRunner → subscribe bus → map envelope → UI callback
// 2. SessionRunner 后台 fiber 执行 durable 主循环，将 AgentEvent 发布到 bus
// 3. bus.subscribe 返回 Stream，直到 turn_end 事件触发优雅关闭
// 4. RunError 被 catchAll 捕获，转为 error + turn_end 事件发布到 bus（保证 Stream 优雅关闭）

/**
 * 用 config 构造一个 AgentLoopService Layer（V2 唯一生产路径）。
 *
 * P0-4 SubTask 4.6: V1/V2 双轨委托已移除，V2 SessionRunner 为唯一内部实现。
 * V1 公开 API（run）保留向后兼容（返回 Stream<AgentEvent> 供 UI 消费），
 * 内部通过 AgentEventBus 桥接 SessionRunner 事件 → Stream。
 *
 * 内部构造 SessionRunnerConfig（provider / toolRegistry / executeTool / modelId），
 * 通过 makeSessionRunnerLive 提供 SessionRunner Layer，
 * 内部提供：SessionRunnerModel（真实 BUILTIN_MODELS catalog）+ SessionContextEpoch +
 * SessionSnapshots（真实快照捕获）+ SessionHistory（独立 history 模块）。
 *
 * Layer R 通道：SessionStore | AgentEventBus | DrizzleDbService（由调用方提供）。
 * - SessionStore / AgentEventBus：run 方法执行时解析
 * - DrizzleDbService：SessionRunner Layer 构建时解析（buildSessionRunnerInternals 依赖）
 */
export function makeAgentLoopLive(
  config: AgentLoopConfig,
): Layer.Layer<AgentLoopService, never, SessionStore | AgentEventBus | DrizzleDbService> {
  // ── 构造 SessionRunnerConfig（P2-3: Provider 已统一为 SessionRunnerLLM 别名，无需强转）──
  const runnerConfig: SessionRunnerConfig = {
    provider: config.provider,
    toolRegistry: config.toolRegistry,
    // Task 1.2 (codebase-deep-slim-v2): 工具执行统一走 ToolExecutorService
    // （SecurityService 权限检查 + 命令过滤 + sanitizeToolResult + Telemetry + AuditLog）。
    // Task 1.1 已把 ToolExecutorService.execute 错误通道改为 never（Live 内部 catchAllCause
    // 折叠为 isError=true 的 ToolResult），故 Some 分支无需再包 catchAllCause。
    // serviceOption fallback 保留 V1 def.execute + catchAllCause 路径，兼容未注入
    // ToolExecutorServiceLive 的测试环境（cli/desktop 调用方尚未注入；Task 1.7+ 处理）。
    executeTool: (def, input, ctx) =>
      Effect.serviceOption(ToolExecutorService).pipe(
        Effect.flatMap((opt) =>
          opt._tag === 'Some'
            ? opt.value.execute(def.name, input, ctx)
            : def.execute(input, ctx).pipe(
                Effect.catchAllCause((cause) => {
                  const failure = Cause.failureOption(cause);
                  const err = failure._tag === 'Some' ? failure.value : null;
                  const msg = err instanceof Error ? err.message : 'Tool execution failed';
                  return Effect.succeed({ output: msg, isError: true } as ToolResult);
                }),
              ),
        ),
      ),
    defaultModelId: config.modelId,
    defaultVariant: config.modelVariant,
    maxSessionTokens: config.maxSessionTokens,
    maxSteps: config.maxIterations,
    // ADR-009: 透传 workdir 到 SessionRunner，最终流入 ToolContext.workdir
    workdir: config.workdir,
    // Task P1-3: 透传 ToolSearchService（可选），缺失则 SessionRunner 保持原行为
    toolSearch: config.toolSearch ? { search: config.toolSearch } : undefined,
    // goalMode 默认值（可被 per-run req.goalMode 覆盖，见 run 方法）
    goalMode: config.goalMode,
    goal: config.goal,
  };

  // ── 构造 SessionRunner Layer（内部提供 SessionRunnerModel + SessionContextEpoch +
  //    SessionSnapshots + SessionHistory；P0-4 SubTask 4.5: 真实 model registry 替代 TestLive）──
  const runnerLayer = Layer.provide(
    makeSessionRunnerLive(runnerConfig),
    Layer.mergeAll(
      makeSessionRunnerModelLive(catalogFromBuiltinModels(listBuiltinModels())),
      SessionContextEpochLive,
      SessionSnapshotsPersistentLive,
      SessionHistoryLive,
    ),
  );

  // Task P1-17: StopHooksService 内部提供（独立于 HookService）
  // - 通过 Layer.mergeAll 注入到 AgentLoopService effect 的 R 通道
  // - 在 run 方法中按 config.enableStopHooks 控制是否执行
  const stopHooksLayer = StopHooksServiceLive;

  return Layer.provide(
    Layer.effect(
      AgentLoopService,
      Effect.gen(function* () {
        const runner = yield* SessionRunner;
        // Task P1-17: 捕获 StopHooksService（构造时解析，run 调用时直接使用）
        const stopHooks = yield* StopHooksService;
        const stopHooksEnabled = config.enableStopHooks !== false;

        return AgentLoopService.of({
          // V1 run 入口（委托 V2 SessionRunner，通过 AgentEventBus 桥接 Stream）
          run: (
            req: AgentRequest,
          ): Effect.Effect<
            Stream.Stream<AgentEvent, never, ToolRequirements>,
            never,
            SessionStore | AgentEventBus | ToolRequirements
          > =>
            Effect.gen(function* () {
              // 整轮迭代设置 requestId, 通过 FiberRef 跨 Stream 消费传播
              yield* setRequestId();
              // 1. 消毒输入
              const safeInput = UserInputSanitizer.sanitize(req.userInput);
              if (safeInput === null) {
                return Stream.make(
                  Ev.error('输入为空或包含被阻止的内容（prompt injection 检测）'),
                  Ev.turnEnd(),
                );
              }
              // 2. 解析 session id
              const sessionId = makeSessionId(req.sessionId);
              // Task P1-17: 生成 turnId（sessionId + 时间戳，用于 StopHookContext）
              const turnId = `${sessionId}-${Date.now()}`;

              // Task P1-17: stop_pre_sample 阶段（在停止前触发）
              // 若任一 hook 返回 shouldContinue=true，则中断停止（直接返回 turn_end，不执行 runner）
              if (stopHooksEnabled) {
                const preCtx: StopHookContext = {
                  sessionId: req.sessionId,
                  turnId,
                  reason: 'natural_stop',
                  phase: 'stop_pre_sample',
                };
                const preResult = yield* stopHooks
                  .runStopHooks(preCtx)
                  .pipe(
                    Effect.catchAllCause((cause) =>
                      Effect.logWarning(
                        `[AgentLoop] stop_pre_sample hooks 执行失败 (sessionId=${sessionId})`,
                        cause,
                      ).pipe(Effect.as(undefined)),
                    ),
                  );
                if (preResult && preResult.shouldContinue) {
                  // 中断停止：不执行 runner，直接返回 turn_end
                  yield* Effect.logInfo(
                    `[AgentLoop] stop_pre_sample 中断停止 (sessionId=${sessionId}, turnId=${turnId})`,
                  );
                  return Stream.make(Ev.turnEnd());
                }
              }

              // 3. 追加用户消息到 session store (失败不阻断主流程)
              const store = yield* SessionStore;
              yield* store
                .append({ sessionId, role: 'user', content: safeInput })
                .pipe(
                  Effect.catchAllCause((cause) =>
                    Effect.logError(
                      `[AgentLoop] sessionStore.append 失败 (用户输入落库, sessionId=${sessionId})`,
                      cause,
                    ),
                  ),
                );
              // 4. 注册 bus 队列（SessionRunner 将事件发布到此队列）
              const bus = yield* AgentEventBus;
              yield* bus.register(sessionId);
              // 5. Fork SessionRunner 后台 fiber（执行 durable 主循环，发布事件到 bus）
              //    RunError → 发布 error + turn_end 到 bus（保证 Stream 优雅关闭）
              const runnerEffect = runner
                .run({
                  sessionID: req.sessionId,
                  force: true,
                  // 透传 goalMode/goal（per-run 覆盖 config 默认值；goalMode 续行 + system prompt suffix 注入）
                  goalMode: req.goalMode ?? config.goalMode,
                  goal: req.goal ?? config.goal,
                })
                .pipe(
                  Effect.catchAll((err: RunError) =>
                    Effect.gen(function* () {
                      yield* bus
                        .publish(sessionId, Ev.error(err.message))
                        .pipe(Effect.catchAllCause(() => Effect.void));
                      yield* bus
                        .publish(sessionId, Ev.turnEnd())
                        .pipe(Effect.catchAllCause(() => Effect.void));
                    }),
                  ),
                );
              yield* Effect.fork(runnerEffect);
              // 6. 订阅 bus 事件流（turn_end 事件触发 Stream 优雅关闭）
              const envelopeStream = yield* bus.subscribe(sessionId, (env) =>
                Effect.succeed(env.event.type === 'turn_end'),
              );
              // 7. 映射 AgentEventEnvelope → AgentEvent
              const eventStream: Stream.Stream<AgentEvent, never, ToolRequirements> =
                envelopeStream.pipe(Stream.map((env) => env.event));
              // Task 1.3.7: Telemetry 透传 — usage → recordLlmCall, tool_result → recordToolCall
              // TelemetryService 为可选依赖（serviceOption），未装配时 no-op（不阻断主循环）
              const turnStart = Date.now();
              let lastToolCallAt = turnStart;
              const telemetryStream = eventStream.pipe(
                Stream.tap((event) =>
                  Effect.gen(function* () {
                    const opt = yield* Effect.serviceOption(TelemetryService);
                    if (opt._tag === 'None') return;
                    const tel = opt.value;
                    switch (event.type) {
                      case 'tool_call':
                        lastToolCallAt = Date.now();
                        break;
                      case 'usage':
                        yield* tel
                          .recordLlmCall({
                            inputTokens: event.inputTokens,
                            outputTokens: event.outputTokens,
                            latencyMs: Date.now() - turnStart,
                          })
                          .pipe(
                            Effect.catchAllCause((cause) =>
                              Effect.logWarning('[AgentLoop] telemetry.recordLlmCall 失败', cause),
                            ),
                          );
                        break;
                      case 'tool_result':
                        yield* tel
                          .recordToolCall({
                            name: event.name,
                            error: !event.success,
                            durationMs: Date.now() - lastToolCallAt,
                          })
                          .pipe(
                            Effect.catchAllCause((cause) =>
                              Effect.logWarning('[AgentLoop] telemetry.recordToolCall 失败', cause),
                            ),
                          );
                        break;
                    }
                  }),
                ),
              );
              // 8. UI callback 透传
              const dispatchedStream = config.uiCallback
                ? telemetryStream.pipe(makeUiDispatch(config.uiCallback))
                : telemetryStream;
              // Task P1-17: Stream 结束时执行 stop_post_sample + stop_final
              // （turn_end 触发 Stream 优雅关闭后，ensuring 回调执行）
              if (stopHooksEnabled) {
                return dispatchedStream.pipe(
                  Stream.ensuring(
                    Effect.gen(function* () {
                      // stop_post_sample: 注入 progress/attachment
                      const postCtx: StopHookContext = {
                        sessionId: req.sessionId,
                        turnId,
                        reason: 'natural_stop',
                        phase: 'stop_post_sample',
                      };
                      yield* stopHooks
                        .runStopHooks(postCtx)
                        .pipe(
                          Effect.catchAllCause((cause) =>
                            Effect.logWarning(
                              `[AgentLoop] stop_post_sample hooks 执行失败 (sessionId=${sessionId})`,
                              cause,
                            ),
                          ),
                        );
                      // stop_final: 最终结束阶段
                      const finalCtx: StopHookContext = {
                        sessionId: req.sessionId,
                        turnId,
                        reason: 'natural_stop',
                        phase: 'stop_final',
                      };
                      yield* stopHooks
                        .runStopHooks(finalCtx)
                        .pipe(
                          Effect.catchAllCause((cause) =>
                            Effect.logWarning(
                              `[AgentLoop] stop_final hooks 执行失败 (sessionId=${sessionId})`,
                              cause,
                            ),
                          ),
                        );
                    }),
                  ),
                );
              }
              return dispatchedStream;
            }) as Effect.Effect<
              Stream.Stream<AgentEvent, never, ToolRequirements>,
              never,
              SessionStore | AgentEventBus | ToolRequirements
            >,

          // V2 runV2：直接委托 SessionRunner.run（保留接口兼容）
          runV2: (opts: {
            readonly sessionID: string;
            readonly force?: boolean;
          }): Effect.Effect<void, RunError, SessionRunner | ToolRequirements> =>
            Effect.gen(function* () {
              const runnerAtCall = yield* SessionRunner;
              return yield* runnerAtCall.run(opts);
            }),
        });
      }),
    ),
    Layer.mergeAll(runnerLayer, stopHooksLayer),
  );
}

// ============================================================================
// makeAgentLoopLiveV2 已移除（v2-cleanup-activate-v1 阶段 1：逻辑合并进 makeAgentLoopLive）
// ============================================================================
