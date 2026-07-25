import { Effect, Option } from "effect"
import type { ToolCall, ProviderResponse, AgentEvent } from "./types"
import type { SessionId, SessionStoreInterface } from "../session/store"
import type { AgentLoopConfig } from "./loop"
import { TelemetryService } from "../telemetry"
import { AuditLogService, type AuditLogEvent } from "../telemetry"
import { CompactionService } from "./compaction"
import type { CompressLLM } from "../context/compress-llm"
import { HookService } from "../hook/service"
import { HookEvent, type HookResult } from "../hook/types"
import { SecurityService } from "@codepilot/security"

export function recordLlmCallTelemetry(
  input: { readonly inputTokens?: number; readonly outputTokens?: number; readonly latencyMs?: number },
): Effect.Effect<void, never, never> {
  return Effect.gen(function* () {
    const opt = yield* Effect.serviceOption(TelemetryService)
    if (opt._tag === "Some") {
      yield* opt.value.recordLlmCall(input).pipe(
        Effect.catchAllCause((cause) =>
          Effect.logWarning("[AgentLoop] telemetry 记录失败", cause),
        ),
      )
    }
  })
}

export function recordToolCallTelemetry(
  name: string,
  durationMs: number,
  error: boolean,
): Effect.Effect<void, never, never> {
  return Effect.gen(function* () {
    const opt = yield* Effect.serviceOption(TelemetryService)
    if (opt._tag === "Some") {
      yield* opt.value.recordToolCall({ name, durationMs, error }).pipe(
        Effect.catchAllCause((cause) =>
          Effect.logWarning("[AgentLoop] telemetry 记录失败", cause),
        ),
      )
    }
  })
}

export function auditLogEvent(event: AuditLogEvent): Effect.Effect<void, never, never> {
  return Effect.gen(function* () {
    const opt = yield* Effect.serviceOption(AuditLogService)
    if (opt._tag === "Some") {
      yield* opt.value.log(event)
    }
  })
}

export function triggerHook(
  event: HookEvent,
  context: Record<string, unknown>,
  config: AgentLoopConfig,
): Effect.Effect<HookResult | null, never> {
  return Effect.gen(function* () {
    if (config.enableHooks === false) return null
    const hookOpt = yield* Effect.serviceOption(HookService)
    if (hookOpt._tag === "None") return null

    const result = yield* hookOpt.value
      .execute(event, { context })
      .pipe(Effect.catchAllCause(() => Effect.succeed(null)))
    return result
  })
}

export function checkToolPermission(
  toolCall: ToolCall,
  config: AgentLoopConfig,
): Effect.Effect<boolean, never> {
  return Effect.gen(function* () {
    if (config.autoMode) return true

    // 安全策略: fail-closed — SecurityService 不在 context 中时拒绝执行
    // 这防止了 Layer 装配错误导致安全检查被静默绕过
    const secOpt = yield* Effect.serviceOption(SecurityService)
    if (secOpt._tag === "None") {
      yield* Effect.logError(
        `[AgentLoop] SecurityService 不在 Effect context 中 — 拒绝工具调用 ${toolCall.name}（fail-closed）`,
      )
      return false
    }

    const allowed = yield* secOpt.value
      .assertPermission(toolCall.name, {
        toolName: toolCall.name,
        arguments: toolCall.arguments,
      })
      .pipe(
        Effect.catchAllCause((cause) =>
          Effect.logError(
            `[AgentLoop] SecurityService.assertPermission 异常 — 拒绝工具调用 ${toolCall.name}`,
            cause,
          ).pipe(Effect.as(false)),
        ),
      )
    return allowed
  })
}

export function checkCompaction(
  sessionId: SessionId,
  store: SessionStoreInterface,
  config: AgentLoopConfig,
): Effect.Effect<void, never, CompressLLM | HookService> {
  return Effect.gen(function* () {
    if (config.enableCompaction === false) return
    const compactionOpt = yield* Effect.serviceOption(CompactionService)
    if (compactionOpt._tag === "None") return

    const result = yield* compactionOpt.value
      .checkAndCompact(sessionId, store)
      .pipe(
        Effect.catchAllCause((cause) =>
          Effect.logWarning("[AgentLoop] compaction 检查失败", cause).pipe(
            Effect.as(undefined),
          ),
        ),
        Effect.option,
      )

    if (Option.isSome(result) && result.value?.compacted) {
      yield* Effect.logInfo(
        `[AgentLoop] 自动压缩完成: ${result.value.beforeTokens} → ${result.value.afterTokens} tokens, ` +
        `移除 ${result.value.messagesRemoved} 条消息 (策略: ${result.value.strategy})`,
      )
    }
  })
}

export function accumulateAgentEvent(acc: ProviderResponse, event: AgentEvent): ProviderResponse {
  switch (event.type) {
    case "text_delta":
      return { ...acc, text: acc.text + event.text }
    case "thinking_delta":
      return { ...acc, thinking: acc.thinking + event.text }
    case "tool_call":
      return {
        ...acc,
        toolCalls: [...acc.toolCalls, { id: "", name: event.name, arguments: event.arguments }],
      }
    case "usage":
      return {
        ...acc,
        usage: { inputTokens: event.inputTokens, outputTokens: event.outputTokens },
      }
    default:
      return acc
  }
}
