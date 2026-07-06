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
 */
import { Context, Effect, Either, Layer, Ref, Stream } from "effect"
import {
  type AgentEvent,
  type AgentModeName,
  type AgentRequest,
  type ModeConfig,
  type ProviderResponse,
  type ToolCall,
  type ToolResult,
  type UICallback,
  AgentEvent as Ev,
  AgentLoopError,
  ToolExecutionError,
} from "./types"
import {
  GOAL_ACHIEVED_MARKER,
  LOOP_DETECTION_MSG,
  MAX_ITERATIONS,
  MAX_SESSION_TOKENS,
  MAX_TOOL_CALLS_PER_TURN,
  buildContinuationPrompt,
  buildGoalSystemPromptSuffix,
  getModeConfig,
  UserInputSanitizer,
  LoopDetector,
} from "./pipeline"
import { type SessionId, type SessionStoreInterface, SessionStore, makeSessionId } from "./session"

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
// 内部状态
// ============================================================================

interface LoopState {
  readonly sessionId: SessionId
  readonly mode: ModeConfig
  readonly effectiveSystemPrompt: string
  readonly iteration: number
  readonly toolCallCount: number
  readonly goalMode: boolean
  readonly goal: string | undefined
  readonly finalText: string
}

// ============================================================================
// 内部辅助：工具执行和续行决策
// ============================================================================

interface ToolExecResult {
  readonly toolEvents: AgentEvent[]
  readonly toolCallCount: number
  readonly loopDetected: boolean
}

function executeToolCalls(
  toolCalls: ReadonlyArray<ToolCall>,
  state: LoopState,
  config: AgentLoopConfig,
  loopDetector: LoopDetector,
  store: SessionStoreInterface,
): Effect.Effect<ToolExecResult, never, never> {
  return Effect.gen(function* () {
    const maxToolCalls = config.maxToolCallsPerTurn ?? MAX_TOOL_CALLS_PER_TURN
    const toolEvents: AgentEvent[] = []
    let toolCallCount = state.toolCallCount

    for (const toolCall of toolCalls) {
      toolCallCount++
      if (toolCallCount > maxToolCalls) {
        toolEvents.push(Ev.error("已达到单轮工具调用上限 (" + maxToolCalls + ")"))
        break
      }

      const loopDetected = loopDetector.record(toolCall)
      if (loopDetected) {
        toolEvents.push(Ev.error(LOOP_DETECTION_MSG))
        return { toolEvents, toolCallCount, loopDetected: true }
      }

      toolEvents.push(Ev.toolCall(toolCall.name, toolCall.arguments))

      const tool = config.toolRegistry.get(toolCall.name)
      const startTime = Date.now()

      if (!tool) {
        const failResult: ToolResult = {
          toolCallId: toolCall.id,
          name: toolCall.name,
          content: "unknown tool '" + toolCall.name + "'",
          success: false,
          durationMs: 0,
        }
        toolEvents.push(Ev.toolResult(failResult.name, failResult.content, false))
        yield* store
          .append({
            sessionId: state.sessionId,
            role: "tool",
            content: failResult.content,
            toolResults: [failResult],
          })
          .pipe(Effect.catchAllCause(() => Effect.void))
        continue
      }

      const execResult = yield* tool
        .execute(toolCall.arguments)
        .pipe(Effect.catchAllCause(() => Effect.succeed<ToolResult>({
          toolCallId: toolCall.id,
          name: toolCall.name,
          content: "tool '" + toolCall.name + "' execution failed",
          success: false,
          durationMs: Date.now() - startTime,
        })))

      const result: ToolResult = execResult.durationMs === 0
        ? { ...execResult, durationMs: Date.now() - startTime }
        : execResult

      toolEvents.push(Ev.toolResult(result.name, result.content, result.success))

      yield* store
        .append({
          sessionId: state.sessionId,
          role: "tool",
          content: result.content,
          toolResults: [result],
        })
        .pipe(Effect.catchAllCause(() => Effect.void))
    }

    return { toolEvents, toolCallCount, loopDetected: false }
  })
}

function handleContinuation(
  events: AgentEvent[],
  providerResponse: ProviderResponse,
  state: LoopState,
  config: AgentLoopConfig,
  store: SessionStoreInterface,
  cancelledRef: Ref.Ref<boolean>,
  loopDetector: LoopDetector,
  toolExecResult?: ToolExecResult,
): Effect.Effect<Stream.Stream<AgentEvent>, never> {
  if (toolExecResult) {
    if (toolExecResult.loopDetected) {
      return Effect.succeed(
        Stream.fromIterable([...events, ...toolExecResult.toolEvents, Ev.turnEnd()]),
      )
    }
    const nextState: LoopState = {
      ...state,
      iteration: state.iteration + 1,
      toolCallCount: toolExecResult.toolCallCount,
      finalText: providerResponse.text || state.finalText,
    }
    return Effect.succeed(
      Stream.fromIterable([...events, ...toolExecResult.toolEvents]).pipe(
        Stream.concat(Stream.unwrap(loopIteration(nextState, config, cancelledRef, loopDetector))),
      ),
    )
  }

  if (state.goalMode && !providerResponse.text.includes(GOAL_ACHIEVED_MARKER)) {
    return Effect.gen(function* () {
      const contPrompt = buildContinuationPrompt()
      yield* store
        .append({
          sessionId: state.sessionId,
          role: "user",
          content: contPrompt,
        })
        .pipe(Effect.catchAllCause(() => Effect.void))

      const nextState: LoopState = {
        ...state,
        iteration: state.iteration + 1,
        finalText: providerResponse.text,
      }
      return Stream.fromIterable(events).pipe(
        Stream.concat(Stream.unwrap(loopIteration(nextState, config, cancelledRef, loopDetector))),
      )
    })
  }

  const finalEvents = [...events]
  if (state.goalMode && providerResponse.text.includes(GOAL_ACHIEVED_MARKER)) {
    finalEvents.push(Ev.goalAchieved(providerResponse.text))
  }
  finalEvents.push(Ev.turnEnd())
  return Effect.succeed(Stream.fromIterable(finalEvents))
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
   */
  readonly run: (req: AgentRequest) => Effect.Effect<Stream.Stream<AgentEvent>, never, SessionStore>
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
// 内部辅助：递归构造迭代流
// ============================================================================

/** 单次迭代：调用 provider → emit text/usage → 执行工具 → 决定是否续行。 */
function loopIteration(
  state: LoopState,
  config: AgentLoopConfig,
  cancelledRef: Ref.Ref<boolean>,
  loopDetector: LoopDetector,
): Effect.Effect<Stream.Stream<AgentEvent>, never, SessionStore> {
  return Effect.gen(function* () {
    const store = yield* SessionStore

    // 1. 取消检查
    const cancelled = yield* Ref.get(cancelledRef)
    if (cancelled) {
      return Stream.make(Ev.error("[Agent 执行被取消]"), Ev.turnEnd())
    }

    // 2. 迭代上限检查（Goal Mode 下跳过）
    const maxIter = config.maxIterations ?? MAX_ITERATIONS
    if (!state.goalMode && state.iteration > maxIter) {
      const msg = "已达到最大迭代次数上限 (" + maxIter + ")，停止执行"
      return Stream.make(Ev.error(msg), Ev.turnEnd())
    }

    // 3. token 上限检查（Goal Mode 下跳过）
    const maxTokens = config.maxSessionTokens ?? MAX_SESSION_TOKENS
    if (!state.goalMode) {
      const stats = yield* store.stats(state.sessionId)
      if (stats.totalTokens > maxTokens) {
        const msg = "已达到会话 token 上限 (" + maxTokens + ")，停止执行"
        return Stream.make(Ev.error(msg), Ev.turnEnd())
      }
    }

    // 4. 准备上下文（从 session history 构造）
    const history = yield* store.context(state.sessionId)
    const messages = history.map((m) => ({
      role: (m.role === "tool" ? "assistant" : m.role) as "user" | "assistant" | "system",
      content: m.content,
    }))

    // 5. 调用 provider（用 Effect.either 捕获错误）
    const chatResult = yield* config.provider
      .chat({
        messages,
        systemPrompt: state.effectiveSystemPrompt,
        tools: config.toolRegistry.formatToolsForLLM(),
      })
      .pipe(Effect.either)

    if (Either.isLeft(chatResult)) {
      const errMsg = chatResult.left.message
      return Stream.make(Ev.error("[LLM 调用失败: " + errMsg + "]"), Ev.turnEnd())
    }
    const providerResponse: ProviderResponse = chatResult.right

    // 6. 追加 assistant 消息到 session（忽略失败）
    const assistantMsg = config.provider.formatAssistantMessage(
      providerResponse.text,
      providerResponse.toolCalls,
    )
    yield* store
      .append({
        sessionId: state.sessionId,
        role: "assistant",
        content: assistantMsg,
        thinking: providerResponse.thinking || undefined,
        toolCalls: providerResponse.toolCalls,
      })
      .pipe(Effect.catchAllCause(() => Effect.void))

    // 7. 构造本次迭代的事件
    const events: AgentEvent[] = []
    if (providerResponse.text) {
      events.push(Ev.textDelta(providerResponse.text))
    }
    if (providerResponse.thinking) {
      events.push(Ev.thinkingDelta(providerResponse.thinking))
    }
    events.push(Ev.usage(providerResponse.usage.inputTokens, providerResponse.usage.outputTokens))

    // 8. 工具调用处理
    if (providerResponse.toolCalls.length === 0) {
      return yield* handleContinuation(events, providerResponse, state, config, store, cancelledRef, loopDetector)
    }

    // 9. 执行工具
    const toolExecResult = yield* executeToolCalls(
      providerResponse.toolCalls,
      state,
      config,
      loopDetector,
      store,
    )

    // 10. 处理续行
    return yield* handleContinuation(events, providerResponse, state, config, store, cancelledRef, loopDetector, toolExecResult)
  })
}

// ============================================================================
// AgentLoop Live Layer 构造器
// ============================================================================

/** 用 config 构造一个 AgentLoopService Layer。 */
export function makeAgentLoopLive(config: AgentLoopConfig): Layer.Layer<AgentLoopService> {
  return Layer.succeed(
    AgentLoopService,
    AgentLoopService.of({
      run: (req: AgentRequest): Effect.Effect<Stream.Stream<AgentEvent>, never, SessionStore> =>
        Effect.gen(function* () {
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
            .pipe(Effect.catchAllCause(() => Effect.void))

          // 7. 构造初始状态
          const initialState: LoopState = {
            sessionId,
            mode: modeConfig,
            effectiveSystemPrompt: effectivePrompt,
            iteration: 1,
            toolCallCount: 0,
            goalMode: req.goalMode ?? false,
            goal: req.goal,
            finalText: "",
          }

          // 8. 启动循环流
          const stream = Stream.unwrap(
            loopIteration(initialState, config, cancelledRef, loopDetector),
          )

          // 9. 包装：将 ui callback 透传到每个事件
          if (config.uiCallback) {
            const cb = config.uiCallback
            return stream.pipe(
Stream.tap((event) =>
                Effect.sync(() => {
                  try {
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
                        break
                    }
                  } catch {
                    // UI 回调静默失败
                  }
                }),
              )
            )
          }

          return stream
        }),
    }),
  )
}