import { Effect } from "effect"
import { SleepInput, toInputSchema } from "../schema"
import { ToolContext, ToolDefinition, ToolError, ToolResult, textResult } from "@codepilot/tool"
import { decodeInput as makeDecoder } from "../utils"
import type { ToolV2 } from "@codepilot/tool"
import { toolDefinitionToV2 } from "./registry/v2-bridge"

/**
 * sleep tool — 阻塞当前执行指定毫秒（P4-3）。
 *
 * 用于在工具调用间插入延迟（如等待异步任务、轮询间隔、限速退避）。
 * 上限 60 秒，防止长时间阻塞 agent loop。
 */

export const name = "sleep"

export const description = `Sleep (block) for the given number of milliseconds, up to 60000. Use for polling intervals, rate-limit backoff, or waiting on asynchronous side effects. Blocks the tool execution fiber only — other fibers continue.`

const decodeInput = makeDecoder(name, SleepInput)

export function execute(
  rawInput: unknown,
  _ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    const input = yield* decodeInput(rawInput)
    yield* Effect.sleep(`${input.ms} millis`)
    return textResult(`Slept for ${input.ms}ms.`, {
      metadata: { ms: input.ms },
    })
  })
}

export const SleepTool: ToolDefinition = {
  name,
  description,
  inputSchema: toInputSchema(SleepInput),
  execute,
  maxResultSizeChars: 1000,
}

// ============================================================================
// V2 Tool Definition（Task 16: 迁移到 Tool.make 工厂）
// ============================================================================

/**
 * sleep 工具 V2 实例（opaque ToolV2）。
 *
 * 未集成 ManagedFiles（output 仅 "Slept for Xms"，不会超阈值）。
 */
export const SleepToolV2: ToolV2<typeof SleepInput.Type, unknown> =
  toolDefinitionToV2(SleepTool, SleepInput)
