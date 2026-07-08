/**
 * AgentLoopService — Agent 核心循环（Effect Stream 驱动）。
 *
 * 设计决策（修复 Python 双循环技术债）：
 * - Python 版同时存在 `AgentLoop._run_loop`（loop.py）与 `AgentPipeline.run`
 *   （pipeline.py）两套循环逻辑，功能高度重复且行为略有差异，是技术债。
 * - TS 版统一为 *单一* `AgentLoopService.run`，返回 `Effect<Stream<AgentEvent>>`，
 *   Pipeline 退化为配置（见 pipeline.ts），不再实现循环本身。
 *
 * 全盘 Effect-TS（ADR-024）：
 * - 用 Context.Tag + Service 模式
 * - 用 Effect.gen 组织副作用
 * - 用 Stream 驱动流式输出（text_delta / tool_call / tool_result / ...）
 * - 用 Ref 管理可变状态（iteration / cancelled）
 * - 用 Effect.either / Effect.catchAllCause 处理错误（不用 try-catch）
 *
 * DP-09 决策：Session 设计采用 OpenCode Session V2（见 session.ts）。
 *
 * 关键不变量：
 * - 所有引用的符号都显式 import（修复 Python 版 loop.py 未导入符号问题）。
 * - 错误通过 Effect.either 捕获，转为 `error` 事件（不中断流）。
 *
 * 运行逻辑（loopIteration / executeToolCalls / handleContinuation）已拆分到 loop-runner.ts。
 */
import { Context, Effect, Layer, Option, Ref, Stream } from "effect"
import {
  type AgentEvent,
  type AgentModeName,
  type AgentRequest,
  type UICallback,
  AgentEvent as Ev,
} from "./types"
import {
  buildGoalSystemPromptSuffix,
  getModeConfig,
  UserInputSanitizer,
  LoopDetector,
} from "./pipeline"
import { SessionStore, makeSessionId } from "./session"
import { AgentEventBus } from "./event-bus"
import { setRequestId } from "../telemetry/trace-context"
import { loopIteration } from "./loop-runner"

// ============================================================================
// 外部依赖接口（由 providers / tools 模块在后续阶段实现）
// ============================================================================

/**
 * Provider 接口契约：LLM 提供方。
 *
 * 由 providers 模块在 Phase 2 后续阶段实现，本模块仅依赖此契约。
 */
export interface Provider {
  readonly chat: (params: {
    readonly messages: ReadonlyArray<{ readonly role: "user" | "assistant" | "system"; readonly content: string }>
    readonly systemPrompt: string
    readonly tools: ReadonlyArray<unknown>
  }) => Effect.Effect<ProviderResponse, AgentLoopError>
  readonly formatAssistantMessage: (text: string, toolCalls: ReadonlyArray<ToolCall>) => string
}

/**
 * 工具注册表接口契约。
 *
 * 由 tools 模块在后续阶段实现，本模块仅依赖此契约。
 */
export interface ToolRegistry {
  readonly get: (name: string) => ToolDefinition | undefined
  readonly list: () => ReadonlyArray<ToolDefinition>
  readonly filterByPolicy: (opts: { readonly readonly: boolean }) => ReadonlyArray<ToolDefinition>
  /** 返回 LLM 可识别的工具定义列表（由具体 registry 实现格式转换）。 */
  readonly formatToolsForLLM: () => ReadonlyArray<unknown>
}

/** 单个工具定义。 */
export interface ToolDefinition {
  readonly name: string
  readonly description: string
  readonly idempotent: boolean
  /** JSON Schema object describing expected input shape (for LLM tool discovery). */
  readonly inputSchema?: Record<string, unknown>
  readonly execute: (
    args: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<ToolResult, ToolExecutionError>
}

// ============================================================================
// AgentLoopConfig
// ============================================================================

/** AgentLoop 的配置。 */
export interface AgentLoopConfig {
  readonly provider: Provider
  readonly toolRegistry: ToolRegistry
  readonly uiCallback?: UICallback
  readonly maxToolCallsPerTurn?: number
  readonly maxIterations?: number
  readonly maxSessionTokens?: number
  readonly defaultMode?: AgentModeName
  readonly systemPrompt?: string
}



// ============================================================================
// AgentLoopService（OpenCode V2 Context.Tag 模式）
// ============================================================================

/** AgentLoopService 服务接口。 */
export interface AgentLoopServiceInterface {
  /**
   * 执行一次 Agent 循环，返回 AgentEvent 流。
   *
   * 流以 `turn_end` 事件结束；若中途出错，会先 emit `error` 事件再结束。
   *
   * 事件总线（T3.3 修复 #16）：
   * - 若环境含 `AgentEventBus`，run 会通过 `Stream.tap` 把每个 AgentEvent 发布到 bus
   * - 若环境不含 `AgentEventBus`，跳过发布（向后兼容）
   * - Session 消费者通过 `AgentEventBus.subscribe(sessionId, until)` 订阅事件流
   * - publish 失败不阻断主流程（catchAllCause 静默降级）
   */
  readonly run: (req: AgentRequest) => Effect.Effect<Stream.Stream<AgentEvent>, never, SessionStore | AgentEventBus>
}

/**
 * AgentLoopService — 全盘 Effect-TS（ADR-024）。
 *
 * 用法：
 * ```ts
 * const stream = yield* AgentLoopService.run({ userInput, sessionId })
 * yield* stream.pipe(Stream.runForEach((ev) => Effect.sync(() => console.log(ev))))
 * ```
 */
export class AgentLoopService extends Context.Tag("AgentLoopService")<
  AgentLoopService,
  AgentLoopServiceInterface
>() {}

// ============================================================================
// AgentLoop Live Layer 构造器
// ============================================================================

/** 用 config 构造一个 AgentLoopService Layer。 */
export function makeAgentLoopLive(config: AgentLoopConfig): Layer.Layer<AgentLoopService> {
  return Layer.succeed(
    AgentLoopService,
    AgentLoopService.of({
      run: (req: AgentRequest): Effect.Effect<Stream.Stream<AgentEvent>, never, SessionStore | AgentEventBus> =>
        // Task 1.3.6: 整轮迭代设置 requestId, 所有 LLM/工具调用共享同一 requestId
        // (通过 FiberRef 传播, 对应 OpenTelemetry context propagation)
        // 使用 setRequestId (FiberRef.set) 而非 withRequestId (Effect.locally):
        // run 返回 Stream, Stream 消费发生在 Effect.locally 作用域之外,
        // FiberRef.set 持久设置, 跨 Stream 消费传播。
        Effect.gen(function* () {
          yield* setRequestId()
          // 1. 消毒输入
          const safeInput = UserInputSanitizer.sanitize(req.userInput)
          if (safeInput === null) {
            return Stream.make(
              Ev.error("输入为空或包含被阻止的内容（prompt injection 检测）"),
              Ev.turnEnd(),
            )
          }

          // 2. 解析 session id
          const sessionId = makeSessionId(req.sessionId)

          // 3. 准备 mode config
          const modeName: AgentModeName = req.mode ?? config.defaultMode ?? "code"
          const modeConfig = config.systemPrompt
            ? { ...getModeConfig(modeName), systemPrompt: config.systemPrompt }
            : getModeConfig(modeName)

          // 4. 构造 effective system prompt（含 Goal Mode 后缀）
          let effectivePrompt = modeConfig.systemPrompt
          if (req.goalMode && req.goal) {
            effectivePrompt = effectivePrompt + buildGoalSystemPromptSuffix(req.goal)
          }

          // 5. 取消标志 + 循环检测器
          const cancelledRef = yield* Ref.make(false)
          const loopDetector = new LoopDetector()

          // 6. 追加用户消息到 session
          const store = yield* SessionStore
          yield* store
            .append({
              sessionId,
              role: "user",
              content: safeInput,
            })
            .pipe(
              Effect.catchAllCause((cause) =>
                Effect.logError(
                  `[AgentLoop] sessionStore.append 失败 (用户输入落库, sessionId=${sessionId})`,
                  cause,
                ),
              ),
            )

          // 7. 构造初始状态
          const initialState = {
            sessionId,
            effectiveSystemPrompt: effectivePrompt,
            iteration: 1,
            toolCallCount: 0,
            goalMode: req.goalMode ?? false,
            goal: req.goal,
            finalText: "",
          }

          // 8. 启动循环流
          const stream = Stream.unwrap(
            loopIteration(initialState, config, cancelledRef, loopDetector, store),
          )

          // 9. 事件总线发布（T3.3 修复 #16）：
          //    若环境含 AgentEventBus，把每个 AgentEvent 发布到 bus，解耦 AgentLoop 与 Session。
          //    若环境不含 AgentEventBus，跳过发布（向后兼容旧测试与无 bus 场景）。
          //    publish 失败不阻断主流程（catchAllCause 降级为 logError 记录）。
          const ctx = yield* Effect.context<AgentEventBus>()
          const busOption = Context.getOption(ctx, AgentEventBus)
          const eventStream = Option.match(busOption, {
            onNone: () => stream,
            onSome: (bus) =>
              stream.pipe(
                Stream.tap((event) =>
                  bus.publish(sessionId, event).pipe(
                    Effect.catchAllCause((cause) =>
                      Effect.logError(
                        `[AgentLoop] AgentEventBus.publish 失败 (sessionId=${sessionId}, eventType=${event.type})`,
                        cause,
                      ),
                    ),
                  ),
                ),
              ),
          })

          // 10. 包装：将 ui callback 透传到每个事件
          if (config.uiCallback) {
            const cb = config.uiCallback
            // 用 switch(ev.type) 替代 dispatch Record，让 TS 基于 discriminated union 自动 narrow，
            // 消除 (ev as any).text/name/... 类型擦除（Task 2.2.3 S2 类型安全修复）。
            const dispatch = (event: AgentEvent, cb: UICallback): void => {
              switch (event.type) {
                case "text_delta":
                  cb.onTextDelta(event.text)
                  break
                case "thinking_delta":
                  cb.onThinkingDelta(event.text)
                  break
                case "tool_call":
                  cb.onToolCall(event.name, event.arguments)
                  break
                case "tool_result":
                  cb.onToolResult(event.name, event.result, event.success)
                  break
                case "usage":
                  cb.onUsage(event.inputTokens, event.outputTokens)
                  break
                case "error":
                  cb.onError(event.error)
                  break
                case "turn_end":
                  cb.onTurnEnd()
                  break
                case "goal_achieved":
                  // goal_achieved 无 UI 回调（与原 dispatch 中 () => {} 一致）
                  break
              }
            }
            return eventStream.pipe(
              Stream.tap((event) =>
                Effect.sync(() => {
                  try {
                    dispatch(event, cb)
                  } catch {
                    // UI 回调静默失败
                  }
                }),
              ),
            )
          }

          return eventStream
        }),
    }),
  )
}