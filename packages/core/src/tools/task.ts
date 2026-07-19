import { Effect } from "effect"
import { SchedulerService } from "../scheduler"
import { TaskInput } from "../schema"
import { ToolContext, ToolDefinition, ToolError, ToolResult, textResult } from "@codepilot/tool"
import { decodeInput as makeDecoder } from "../utils"
import type { ToolV2 } from "@codepilot/tool"
import { toolDefinitionToV2 } from "./registry/v2-bridge"

/**
 * task tool — 定时任务管理（迁移自 Python scheduler.py + ScheduleCronTool）。
 *
 * 对应 Python: codepilot_tools/_impl/scheduler.py（ScheduleCronTool）
 *
 * 设计要点（与 Python 版对齐）:
 * - 输入 action: create/list/delete/enable/disable（Python）→ create/list/get/cancel/enable/disable（TS）
 * - TS 新增 get 单任务查询（Python: SchedulerManager.get_task）
 * - create 需要 name + cronExpr + taskPrompt（Python: name + cron_expr + task_prompt）
 * - cancel/delete/enable/disable 需要 taskId（Python: task_id）
 * - 通过 SchedulerService 持久化（Drizzle scheduled_task 表，重启后任务不丢失）
 *
 * 与 Python 版差异:
 * - Python 使用 APScheduler AsyncIOScheduler；TS 使用 node-cron + Drizzle 持久化
 * - Python 端口名 delete → TS cancel（避免与 memory.delete 混淆，且更符合语义）
 * - Python ScheduleCronTool 名为 schedule_cron；TS 简化为 task（任务管理更通用）
 * - Python 在不可用时返回降级提示；TS 通过 SchedulerService 错误传播
 *
 * 依赖: SchedulerService（node-cron + Drizzle scheduled_task 表）
 */

export const name = "task"

type TaskInputType = typeof TaskInput.Type

export const description = `Manage scheduled (cron) tasks. Actions: create (name+cronExpr+taskPrompt), list (all tasks), get (by id), cancel (delete by id), enable, disable. Tasks fire on a cron schedule and send the taskPrompt to the agent. Persistence via SQLite means tasks survive restarts. Note: tasks only fire while the scheduler is running (start it via SchedulerService.start()).`

const decodeInput = makeDecoder(name, TaskInput)

export interface TaskToolDeps {
  readonly scheduler: typeof SchedulerService.Service
}

/**
 * 创建 task 工具实例。
 *
 * @param deps.scheduler SchedulerService 实例
 */
export const makeTaskTool = (deps: TaskToolDeps): ToolDefinition => ({
  name,
  description,
  execute: (rawInput: unknown, _ctx: ToolContext): Effect.Effect<ToolResult, ToolError> =>
    Effect.gen(function* () {
      const input = yield* decodeInput(rawInput)
      const sched = deps.scheduler

      switch (input.action) {
        case "create": {
          if (!input.name || !input.name.trim()) {
            return yield* Effect.fail(
              ToolError.validation(name, "action=create requires 'name' parameter"),
            )
          }
          if (!input.cronExpr || !input.cronExpr.trim()) {
            return yield* Effect.fail(
              ToolError.validation(name, "action=create requires 'cronExpr' parameter"),
            )
          }
          if (!input.taskPrompt || !input.taskPrompt.trim()) {
            return yield* Effect.fail(
              ToolError.validation(name, "action=create requires 'taskPrompt' parameter"),
            )
          }
          const taskId = yield* sched
            .schedule({
              name: input.name,
              cron: input.cronExpr,
              taskPrompt: input.taskPrompt,
            })
            .pipe(
              Effect.mapError((err) =>
                ToolError.execution(name, `Task create failed: ${err.message}`, err),
              ),
            )
          return textResult(
            `Scheduled task created.\n  ID: ${taskId}\n  Name: ${input.name}\n  Cron: ${input.cronExpr}\n  Prompt: ${input.taskPrompt.slice(0, 100)}${input.taskPrompt.length > 100 ? "..." : ""}`,
            {
              metadata: {
                action: "create",
                taskId,
                name: input.name,
                cronExpr: input.cronExpr,
              },
            },
          )
        }

        case "list": {
          const tasks = yield* sched.list().pipe(
            Effect.mapError((err) =>
              ToolError.execution(name, `Task list failed: ${err.message}`, err),
            ),
          )
          if (tasks.length === 0) {
            return textResult("No scheduled tasks.", {
              metadata: { action: "list", count: 0 },
            })
          }
          const lines = tasks.map((t) => {
            const status = t.enabled ? "enabled" : "disabled"
            return `  [${status}] ${t.id} - ${t.name} (cron: ${t.cron}, runs: ${t.runCount})`
          })
          return textResult(`Scheduled tasks (${tasks.length}):\n${lines.join("\n")}`, {
            metadata: { action: "list", count: tasks.length },
          })
        }

        case "get": {
          if (!input.taskId) {
            return yield* Effect.fail(
              ToolError.validation(name, "action=get requires 'taskId' parameter"),
            )
          }
          const task = yield* sched.getTask(input.taskId).pipe(
            Effect.mapError((err) =>
              ToolError.execution(name, `Task get failed: ${err.message}`, err),
            ),
          )
          if (!task) {
            return textResult(`Task not found: ${input.taskId}`, {
              isError: true,
              metadata: { action: "get", taskId: input.taskId, found: false },
            })
          }
          const output =
            `Task: ${task.name}\n` +
            `  ID: ${task.id}\n` +
            `  Cron: ${task.cron}\n` +
            `  Enabled: ${task.enabled}\n` +
            `  Run count: ${task.runCount}\n` +
            `  Last run: ${task.lastRun ?? "(never)"}\n` +
            `  Next run: ${task.nextRun ?? "(unknown)"}\n` +
            `  Prompt: ${task.taskPrompt}`
          return textResult(output, {
            metadata: {
              action: "get",
              taskId: task.id,
              name: task.name,
              enabled: task.enabled,
            },
          })
        }

        case "cancel": {
          if (!input.taskId) {
            return yield* Effect.fail(
              ToolError.validation(name, "action=cancel requires 'taskId' parameter"),
            )
          }
          yield* sched.cancel(input.taskId).pipe(
            Effect.mapError((err) =>
              ToolError.execution(name, `Task cancel failed: ${err.message}`, err),
            ),
          )
          return textResult(`Task cancelled: ${input.taskId}`, {
            metadata: { action: "cancel", taskId: input.taskId },
          })
        }

        case "enable": {
          if (!input.taskId) {
            return yield* Effect.fail(
              ToolError.validation(name, "action=enable requires 'taskId' parameter"),
            )
          }
          yield* sched.enable(input.taskId).pipe(
            Effect.mapError((err) =>
              ToolError.execution(name, `Task enable failed: ${err.message}`, err),
            ),
          )
          return textResult(`Task enabled: ${input.taskId}`, {
            metadata: { action: "enable", taskId: input.taskId },
          })
        }

        case "disable": {
          if (!input.taskId) {
            return yield* Effect.fail(
              ToolError.validation(name, "action=disable requires 'taskId' parameter"),
            )
          }
          yield* sched.disable(input.taskId).pipe(
            Effect.mapError((err) =>
              ToolError.execution(name, `Task disable failed: ${err.message}`, err),
            ),
          )
          return textResult(`Task disabled: ${input.taskId}`, {
            metadata: { action: "disable", taskId: input.taskId },
          })
        }

        default:
          return yield* Effect.fail(
            ToolError.validation(name, `Unsupported action: ${input.action}`),
          )
      }
    }),
})

// ============================================================================
// V2 Tool Definition（Task 16: 迁移到 Tool.make 工厂）
// ============================================================================

/**
 * 创建 task 工具 V2 实例（opaque ToolV2）。
 *
 * 未集成 ManagedFiles（task output 为任务列表/状态，不会超阈值）。
 */
export const makeTaskToolV2 = (deps: TaskToolDeps): ToolV2<typeof TaskInput.Type, unknown> =>
  toolDefinitionToV2(makeTaskTool(deps), TaskInput)
