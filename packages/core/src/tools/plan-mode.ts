import { Effect, Ref } from "effect"
import { EnterPlanModeInput, ExitPlanModeInput, toInputSchema } from "../schema"
import { ToolContext, ToolDefinition, ToolError, ToolResult, textResult } from "@codepilot/tool"
import { decodeInput as makeDecoder } from "../utils"
import type { ToolV2 } from "@codepilot/tool"
import { toolDefinitionToV2 } from "./registry/v2-bridge"

/**
 * plan-mode tools — 进入/退出计划模式（P4-3）。
 *
 * 计划模式下 agent 仅执行只读分析（不修改文件系统），用于：
 * - 复杂任务分解前的方案设计
 * - 代码库探索与可行性评估
 * - 产出结构化计划供用户审批
 *
 * 状态存储在进程级 Ref 中。enter_plan_mode / exit_plan_mode 成对使用。
 */

interface PlanModeState {
  readonly active: boolean
  readonly goal?: string
  readonly summary?: string
  readonly enteredAt?: number
  readonly exitedAt?: number
}

let stateRef: Ref.Ref<PlanModeState> | undefined
const getRef = (): Ref.Ref<PlanModeState> => {
  if (!stateRef) {
    stateRef = Effect.runSync(Ref.make<PlanModeState>({ active: false }))
  }
  return stateRef
}

/** 测试辅助：重置计划模式状态。 */
export const resetPlanMode = (): Effect.Effect<void> => Ref.set(getRef(), { active: false })

/** 测试辅助：查询当前计划模式状态。 */
export const getPlanModeState = (): Effect.Effect<PlanModeState> => Ref.get(getRef())

// ---------------------------------------------------------------------------
// enter_plan_mode
// ---------------------------------------------------------------------------

export const enterName = "enter_plan_mode"

export const enterDescription = `Enter plan mode. While in plan mode the agent performs read-only analysis only (no filesystem writes) and produces a structured plan. Pass an optional 'goal' to scope the planning effort. Use exit_plan_mode to submit the plan and resume normal execution.`

const decodeEnter = makeDecoder(enterName, EnterPlanModeInput)

function executeEnter(
  rawInput: unknown,
  _ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    const input = yield* decodeEnter(rawInput)
    const prev = yield* Ref.get(getRef())
    if (prev.active) {
      return textResult("Already in plan mode.", {
        metadata: { action: "enter_plan_mode", alreadyActive: true, goal: prev.goal },
      })
    }
    yield* Ref.set(getRef(), {
      active: true,
      goal: input.goal,
      enteredAt: Date.now(),
    })
    return textResult(
      `Entered plan mode${input.goal ? ` (goal: ${input.goal})` : ""}. Read-only analysis only until exit_plan_mode is called.`,
      { metadata: { action: "enter_plan_mode", goal: input.goal } },
    )
  })
}

export const EnterPlanModeTool: ToolDefinition = {
  name: enterName,
  description: enterDescription,
  inputSchema: toInputSchema(EnterPlanModeInput),
  execute: executeEnter,
  maxResultSizeChars: 2000,
}

// ---------------------------------------------------------------------------
// exit_plan_mode
// ---------------------------------------------------------------------------

export const exitName = "exit_plan_mode"

export const exitDescription = `Exit plan mode and submit the plan. Pass an optional 'summary' describing the plan. After exiting, normal filesystem-modifying tools become available again.`

const decodeExit = makeDecoder(exitName, ExitPlanModeInput)

function executeExit(
  rawInput: unknown,
  _ctx: ToolContext,
): Effect.Effect<ToolResult, ToolError> {
  return Effect.gen(function* () {
    const input = yield* decodeExit(rawInput)
    const prev = yield* Ref.get(getRef())
    if (!prev.active) {
      return textResult("Not currently in plan mode.", {
        metadata: { action: "exit_plan_mode", wasActive: false },
      })
    }
    yield* Ref.set(getRef(), {
      active: false,
      goal: prev.goal,
      summary: input.summary,
      enteredAt: prev.enteredAt,
      exitedAt: Date.now(),
    })
    return textResult(
      `Exited plan mode.${input.summary ? ` Plan summary: ${input.summary}` : ""}`,
      { metadata: { action: "exit_plan_mode", summary: input.summary } },
    )
  })
}

export const ExitPlanModeTool: ToolDefinition = {
  name: exitName,
  description: exitDescription,
  inputSchema: toInputSchema(ExitPlanModeInput),
  execute: executeExit,
  maxResultSizeChars: 5000,
}

// ============================================================================
// V2 Tool Definition（Task 16: 迁移到 Tool.make 工厂）
// ============================================================================

/**
 * enter_plan_mode 工具 V2 实例（opaque ToolV2）。
 *
 * 未集成 ManagedFiles（output 为状态文本，不会超阈值）。
 */
export const EnterPlanModeToolV2: ToolV2<typeof EnterPlanModeInput.Type, unknown> =
  toolDefinitionToV2(EnterPlanModeTool, EnterPlanModeInput)

/**
 * exit_plan_mode 工具 V2 实例（opaque ToolV2）。
 *
 * 未集成 ManagedFiles（output 为状态文本，不会超阈值）。
 */
export const ExitPlanModeToolV2: ToolV2<typeof ExitPlanModeInput.Type, unknown> =
  toolDefinitionToV2(ExitPlanModeTool, ExitPlanModeInput)
