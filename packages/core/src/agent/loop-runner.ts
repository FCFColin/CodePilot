/**
 * AgentLoop runner — 循环迭代与工具执行（从 loop.ts 拆分）。
 *
 * 包含：
 * - loopIteration: 单次迭代：调用 provider → emit text/usage → 执行工具 → 决定是否续行
 * - executeToolCalls: 执行工具调用
 * - handleContinuation: 处理续行决策
 * - telemetry 辅助函数
 *
 * 与 loop.ts 的关系：
 * - loop.ts: AgentLoopService + AgentLoopConfig + makeAgentLoopLive（服务定义与装配）
 * - loop-runner.ts: loopIteration + executeToolCalls + handleContinuation（运行逻辑）
 */
import { Effect, Either, Option, Ref, Stream } from "effect"
import type { ToolCall, ToolResult } from "./types"
import {
  AgentEvent as Ev,
  type AgentEvent,
  type AgentLoopError,
  type ToolExecutionError,
  type ProviderResponse,
} from "./types"
import {
  GOAL_ACHIEVED_MARKER,
  LOOP_DETECTION_MSG,
  MAX_ITERATIONS,
  MAX_SESSION_TOKENS,
  MAX_TOOL_CALLS_PER_TURN,
  buildContinuationPrompt,
  LoopDetector,
} from "./pipeline"
import type { SessionId, SessionStoreInterface } from "./session"
import type { AgentLoopConfig, Provider, ToolRegistry } from "./loop"
// Task 1.3.6 (S3 可观测性修复): Telemetry 消费 + requestId 传播
import { TelemetryService } from "../telemetry/service"

// ============================================================================
// 内部状态
// ============================================================================

interface LoopState {
  readonly sessionId: SessionId
  readonly effectiveSystemPrompt: string
  readonly iteration: number
  readonly toolCallCount: number
  readonly goalMode: boolean
  readonly goal: string | undefined
  readonly finalText: string
}

interface ToolExecResult {
  readonly toolEvents: AgentEvent[]
  readonly toolCallCount: number
  readonly loopDetected: boolean
}

// ============================================================================
// Telemetry 可选消费辅助
// ============================================================================

/** 记录 telemetry metric (可选, Telemetry 未装配时 no-op) */
function recordTelemetry<T>(
  action: (telemetry: TelemetryService) => Effect.Effect<void, never, never>,
): Effect.Effect<void, never, never> {
  return Effect.gen(function* () {
    const opt = yield* Effect.serviceOption(TelemetryService)
    if (opt._tag === "Some") {
      yield* action(opt.value).pipe(
        Effect.catchAllCause((cause) =>
          Effect.logWarning("[AgentLoop] telemetry 记录失败", cause),
        ),
      )
    }
  })
}

/** 记录 LLM 调用 metric */
function recordLlmCallTelemetry(
  input: { readonly inputTokens?: number; readonly outputTokens?: number; readonly latencyMs?: number },
): Effect.Effect<void, never, never> {
  return recordTelemetry((telemetry) => telemetry.recordLlmCall(input))
}

/** 记录工具调用 metric */
function recordToolCallTelemetry(
  name: string,
  durationMs: number,
  error: boolean,
): Effect.Effect<void, never, never> {
  return recordTelemetry((telemetry) => telemetry.recordToolCall({ name, durationMs, error }))
}

// ============================================================================
// 工具执行
// ============================================================================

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
        // Task 1.3.6: 未知工具调用记为 tool error (Telemetry 未装配时 no-op)
        yield* recordToolCallTelemetry(toolCall.name, 0, true)
        yield* store
          .append({
            sessionId: state.sessionId,
            role: "tool",
            content: failResult.content,
            toolResults: [failResult],
          })
          .pipe(
            Effect.catchAllCause((cause) =>
              Effect.logError(
                `[AgentLoop] sessionStore.append 失败 (unknown tool 结果落库, sessionId=${state.sessionId}, tool=${toolCall.name})`,
                cause,
              ),
            ),
          )
        continue
      }

      const execResult = yield* tool
        .execute(toolCall.arguments)
        .pipe(Effect.catchAllCause((cause) =>
          Effect.gen(function* () {
            yield* Effect.logError("[AgentLoop] tool execution failed", {
              toolName: toolCall.name,
              toolCallId: toolCall.id,
              cause,
            })
            return yield* Effect.succeed<ToolResult>({
              toolCallId: toolCall.id,
              name: toolCall.name,
              content: "tool '" + toolCall.name + "' execution failed",
              success: false,
              durationMs: Date.now() - startTime,
            })
          })
        ))

      const result: ToolResult = execResult.durationMs === 0
        ? { ...execResult, durationMs: Date.now() - startTime }
        : execResult

      toolEvents.push(Ev.toolResult(result.name, result.content, result.success))

      yield* recordToolCallTelemetry(result.name, result.durationMs, !result.success)

      yield* store
        .append({
          sessionId: state.sessionId,
          role: "tool",
          content: result.content,
          toolResults: [result],
        })
        .pipe(
          Effect.catchAllCause((cause) =>
            Effect.logError(
              `[AgentLoop] sessionStore.append 失败 (tool 结果落库, sessionId=${state.sessionId}, tool=${result.name})`,
              cause,
            ),
          ),
        )
    }

    return { toolEvents, toolCallCount, loopDetected: false }
  })
}

// ============================================================================
// 续行决策
// ============================================================================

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
        Stream.concat(Stream.unwrap(loopIteration(nextState, config, cancelledRef, loopDetector, store))),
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
        .pipe(
          Effect.catchAllCause((cause) =>
            Effect.logError(
              `[AgentLoop] sessionStore.append 失败 (goal mode 续写 prompt 落库, sessionId=${state.sessionId})`,
              cause,
            ),
          ),
        )

      const nextState: LoopState = {
        ...state,
        iteration: state.iteration + 1,
        finalText: providerResponse.text,
      }
      return Stream.fromIterable(events).pipe(
        Stream.concat(Stream.unwrap(loopIteration(nextState, config, cancelledRef, loopDetector, store))),
      )
    })
  }

  const finalEvents = [...events]
  if (state.goalMode && providerResponse.text.includes(GOAL_ACHIEVED_MARKER)) {
    finalEvents.push(Ev.goalAchieved(providerResponse.text))
  }
  if (providerResponse.stopReason && providerResponse.stopReason.startsWith("error")) {
    finalEvents.push(Ev.error(providerResponse.stopReason))
  }
  finalEvents.push(Ev.turnEnd())
  return Effect.succeed(Stream.fromIterable(finalEvents))
}

// ============================================================================
// 递归构造迭代流
// ============================================================================

/** 单次迭代：调用 provider → emit text/usage → 执行工具 → 决定是否续行。 */
export function loopIteration(
  state: LoopState,
  config: AgentLoopConfig,
  cancelledRef: Ref.Ref<boolean>,
  loopDetector: LoopDetector,
  store: SessionStoreInterface,
): Effect.Effect<Stream.Stream<AgentEvent>, never> {
  return Effect.gen(function* () {
    const cancelled = yield* Ref.get(cancelledRef)
    if (cancelled) {
      return Stream.make(Ev.error("[Agent 执行被取消]"), Ev.turnEnd())
    }

    const maxIter = config.maxIterations ?? MAX_ITERATIONS
    if (!state.goalMode && state.iteration > maxIter) {
      const msg = "已达到最大迭代次数上限 (" + maxIter + ")，停止执行"
      return Stream.make(Ev.error(msg), Ev.turnEnd())
    }

    const maxTokens = config.maxSessionTokens ?? MAX_SESSION_TOKENS
    if (!state.goalMode) {
      const stats = yield* store.stats(state.sessionId)
      if (stats.totalTokens > maxTokens) {
        const msg = "已达到会话 token 上限 (" + maxTokens + ")，停止执行"
        return Stream.make(Ev.error(msg), Ev.turnEnd())
      }
    }

    const history = yield* store.context(state.sessionId)
    const messages = history.map((m): { role: "user" | "assistant" | "system"; content: string } => ({
      role: m.role === "tool" ? "assistant" : m.role === "user" ? "user" : "system",
      content: m.content,
    }))

    const llmStart = Date.now()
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

    yield* recordLlmCallTelemetry({
      inputTokens: providerResponse.usage.inputTokens,
      outputTokens: providerResponse.usage.outputTokens,
      latencyMs: Date.now() - llmStart,
    })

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
      .pipe(
        Effect.catchAllCause((cause) =>
          Effect.logError(
            `[AgentLoop] sessionStore.append 失败 (assistant 消息落库, sessionId=${state.sessionId})`,
            cause,
          ),
        ),
      )

    const events: AgentEvent[] = []
    if (providerResponse.text) {
      events.push(Ev.textDelta(providerResponse.text))
    }
    if (providerResponse.thinking) {
      events.push(Ev.thinkingDelta(providerResponse.thinking))
    }
    events.push(Ev.usage(providerResponse.usage.inputTokens, providerResponse.usage.outputTokens))

    if (providerResponse.toolCalls.length === 0) {
      if (providerResponse.stopReason && providerResponse.stopReason.startsWith("error")) {
        events.push(Ev.error(providerResponse.stopReason))
      }
      return yield* handleContinuation(events, providerResponse, state, config, store, cancelledRef, loopDetector)
    }

    const toolExecResult = yield* executeToolCalls(
      providerResponse.toolCalls,
      state,
      config,
      loopDetector,
      store,
    )

    return yield* handleContinuation(events, providerResponse, state, config, store, cancelledRef, loopDetector, toolExecResult)
  })
}
