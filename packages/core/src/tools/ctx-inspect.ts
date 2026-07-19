import { Effect } from "effect"
import { CtxInspectInput, toInputSchema } from "../schema"
import { ToolContext, ToolDefinition, ToolError, ToolResult, textResult } from "@codepilot/tool"
import { decodeInput as makeDecoder } from "../utils"
import type { ToolV2 } from "@codepilot/tool"
import { toolDefinitionToV2 } from "./registry/v2-bridge"

/**
 * ctx_inspect tool — 检查当前工具执行上下文（P4-3）。
 *
 * 返回 ToolContext 的字段（sessionID/agentID/messageID/toolCallID/workdir/permissions）。
 * 用于调试工具调用链路或确认上下文传递正确。
 */

export const name = "ctx_inspect"

export const description = `Inspect the current tool execution context. Returns sessionID, agentID, messageID, toolCallID, workdir, and permissions. Pass a specific field name to retrieve only that field. Useful for debugging tool-call wiring and verifying context propagation.`

const decodeInput = makeDecoder(name, CtxInspectInput)

export function execute(
  rawInput: unknown,
  ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    const input = yield* decodeInput(rawInput)
    const snapshot = {
      sessionID: ctx.sessionID,
      agentID: ctx.agentID,
      messageID: ctx.messageID,
      toolCallID: ctx.toolCallID,
      workdir: ctx.workdir ?? null,
      permissions: ctx.permissions ?? [],
      metadata: ctx.metadata ?? {},
    }
    if (input.field) {
      const value = (snapshot as Record<string, unknown>)[input.field]
      if (value === undefined) {
        return yield* Effect.fail(
          ToolError.validation(name, `Unknown context field: ${input.field}`),
        )
      }
      return textResult(`${input.field}: ${JSON.stringify(value)}`, {
        metadata: { field: input.field, value },
      })
    }
    return textResult(JSON.stringify(snapshot, null, 2), { metadata: { context: snapshot } })
  })
}

export const CtxInspectTool: ToolDefinition = {
  name,
  description,
  inputSchema: toInputSchema(CtxInspectInput),
  execute,
  maxResultSizeChars: 20000,
}

// ============================================================================
// V2 Tool Definition（Task 16: 迁移到 Tool.make 工厂）
// ============================================================================

/**
 * ctx_inspect 工具 V2 实例（opaque ToolV2）。
 *
 * 未集成 ManagedFiles（output 为 context JSON 快照，不会超阈值）。
 */
export const CtxInspectToolV2: ToolV2<typeof CtxInspectInput.Type, unknown> =
  toolDefinitionToV2(CtxInspectTool, CtxInspectInput)
