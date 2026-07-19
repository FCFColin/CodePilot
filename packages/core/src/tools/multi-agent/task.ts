// Task 运行时工具集合 — task_output（查询 agent 输出）+ task_stop（停止 agent/team）。
//
// 对标 langcli TaskOutput / TaskStop：成对的任务运行时管理（查询 + 停止）。
//
// 设计要点：
// - 两个工具均使用 V2 Tool.make 工厂创建（opaque ToolV2）
// - execute 内部通过 `yield* SubAgentService` 解析服务
// - task_output：agentId 省略时返回 team 所有成员（leader + members）的输出
//   output 字段为 agent 的 inbox 消息摘要（service 无独立"任务输出"概念）
// - task_stop：
//   - agentId 省略时停止整个 team（委托 SubAgentService.deleteTeam，标记 disbanded）
//   - agentId 指定时通过 TaskStopRegistryService 中断运行中的 agent（P3-8）
//   - 资源清理：Fiber.interrupt 会传播到 AgentLoopService.run 内部的 Effect.fork，
//     从而清理 bus queue / stream subscription / Ref 等资源
// - 幂等：team 不存在返回 stopped=[]；agent 已停止返回 "already-stopped"
import { Effect, Schema } from "effect"
import { Tool, ToolError, type ToolV2 } from "@codepilot/tool"
import { SubAgentService } from "../../subagent/service"
import { SubAgentError } from "../../subagent/types"
import { TaskStopRegistryService } from "../../subagent/teammate"

// ============================================================================
// Schema 定义
// ============================================================================

// --- task_output ---

const TaskOutputInput = Schema.Struct({
  teamId: Schema.String.annotations({ description: "团队 ID" }),
  agentId: Schema.optional(Schema.String).annotations({
    description: "要查询的 agent ID（省略时返回团队所有成员的输出）",
  }),
}).annotations({ identifier: "TaskOutputInput" })

const AgentOutputEntry = Schema.Struct({
  agentId: Schema.String.annotations({ description: "Agent ID" }),
  output: Schema.String.annotations({ description: "Agent 的消息/输出摘要" }),
  status: Schema.String.annotations({ description: "状态：idle（无消息）/ active（有消息）" }),
})

const TaskOutputOutput = Schema.Struct({
  outputs: Schema.Array(AgentOutputEntry).annotations({
    description: "各 agent 的输出列表",
  }),
}).annotations({ identifier: "TaskOutputOutput" })

// --- task_stop ---

const TaskStopInput = Schema.Struct({
  teamId: Schema.String.annotations({ description: "团队 ID" }),
  agentId: Schema.optional(Schema.String).annotations({
    description: "要停止的 agent ID（省略时停止整个团队）",
  }),
}).annotations({ identifier: "TaskStopInput" })

const StoppedEntry = Schema.Struct({
  agentId: Schema.String.annotations({ description: "Agent ID" }),
  status: Schema.String.annotations({
    description:
      "停止状态：stopped / already-stopped / not-running / not-found / not-implemented",
  }),
})

const TaskStopOutput = Schema.Struct({
  teamId: Schema.String.annotations({ description: "团队 ID" }),
  stopped: Schema.Array(StoppedEntry).annotations({
    description: "各 agent 的停止结果列表",
  }),
}).annotations({ identifier: "TaskStopOutput" })

// ============================================================================
// 辅助函数
// ============================================================================

/**
 * 将 agent 的消息列表整理为输出摘要。
 *
 * 格式：每条消息一行 `[from → to] content`，最多 20 条（避免过长）。
 * 无消息时返回空字符串，status="idle"。
 */
function summarizeMessages(
  agentId: string,
  messages: ReadonlyArray<{ from: string; to: string | "broadcast"; content: string; timestamp: number }>,
): { output: string; status: string } {
  if (messages.length === 0) {
    return { output: "", status: "idle" }
  }
  const recent = messages.slice(-20)
  const lines = recent.map(
    (m) => `[${m.from} → ${m.to}] ${m.content}`,
  )
  const prefix = messages.length > 20 ? `(显示最近 20 条，共 ${messages.length} 条)\n` : ""
  return {
    output: prefix + lines.join("\n"),
    status: "active",
  }
}

/**
 * 将 StopAgentResult.status 映射为 StoppedEntry.status。
 *
 * - stopped → "stopped"（成功停止）
 * - already-stopped → "already-stopped"（幂等：之前已停止）
 * - not-running → "not-running"（agent 未在运行，可能从未启动或已完成）
 */
function mapStopStatus(status: "stopped" | "already-stopped" | "not-running"): string {
  return status
}

// ============================================================================
// 工具定义
// ============================================================================

/**
 * TaskOutput 工具 — 查询 agent 的当前输出。
 *
 * 行为：
 * - agentId 指定：返回该 agent 的 inbox 消息摘要
 * - agentId 省略：返回团队所有成员（leader + members）的输出
 *
 * 委托 SubAgentService.getMessages 过滤整理。
 * service 无独立"任务输出"概念，以 agent 的 inbox 消息作为输出上下文。
 */
export const taskOutputTool: ToolV2<
  Schema.Schema.Type<typeof TaskOutputInput>,
  Schema.Schema.Type<typeof TaskOutputOutput>
> = Tool.make({
  name: "task_output",
  description:
    "查询团队中 agent 的当前输出。agentId 省略时返回团队所有成员（leader + members）的输出。" +
    "输出为 agent 的 inbox 消息摘要。",
  input: TaskOutputInput,
  output: TaskOutputOutput,
  execute: (input, _context) =>
    Effect.gen(function* () {
      const svc = yield* SubAgentService

      // 获取团队信息（校验团队存在 + 获取成员列表）
      const team = yield* svc
        .getTeam(input.teamId)
        .pipe(
          Effect.mapError((err: SubAgentError) =>
            ToolError.execution("task_output", err.message, err),
          ),
        )

      if (team === undefined) {
        return yield* Effect.fail(
          ToolError.validation("task_output", `团队不存在: ${input.teamId}`),
        )
      }

      // 确定要查询的 agent 列表
      const targetAgents: string[] =
        input.agentId !== undefined
          ? [input.agentId]
          : [team.leader, ...team.members]

      // 并行查询每个 agent 的消息
      const results = yield* Effect.all(
        targetAgents.map((agentId) =>
          svc
            .getMessages(agentId, { teamId: input.teamId })
            .pipe(
              Effect.map((messages) => {
                const summary = summarizeMessages(agentId, messages)
                return {
                  agentId,
                  output: summary.output,
                  status: summary.status,
                }
              }),
            ),
        ),
        { concurrency: "unbounded" },
      )

      return { outputs: Array.from(results) }
    }) as Effect.Effect<
      Schema.Schema.Type<typeof TaskOutputOutput>,
      ToolError,
      unknown
    >,
})

/**
 * TaskStop 工具 — 停止 agent 或整个团队。
 *
 * 行为：
 * - agentId 省略：停止整个 team（委托 deleteTeam，标记 disbanded）
 *   返回 leader + 所有 members 的停止状态
 * - agentId 指定：停止单个 agent（P3-8：通过 TaskStopRegistryService 中断）
 *   1. 校验 team 存在
 *   2. 校验 agentId 是 team 成员（leader 或 members）
 *   3. 调用 registry.interrupt(teamId, agentId)
 *   4. 返回对应状态（stopped / already-stopped / not-running）
 *
 * 幂等：
 * - team 不存在时返回 stopped=[]（不报错）
 * - agent 已停止时返回 status="already-stopped"
 *
 * 资源清理：
 * - registry.interrupt 调用 Fiber.interrupt（若注册了 Fiber 句柄）
 * - Fiber 中断会传播到 AgentLoopService.run 内部的 Effect.fork，
 *   清理 bus queue / stream subscription / Ref 等资源
 */
export const taskStopTool: ToolV2<
  Schema.Schema.Type<typeof TaskStopInput>,
  Schema.Schema.Type<typeof TaskStopOutput>
> = Tool.make({
  name: "task_stop",
  description:
    "停止团队中指定 agent，或停止整个团队（agentId 省略时）。" +
    "停止团队会标记为 disbanded，无法再发送消息。" +
    "停止单个 agent 会中断其运行（若正在运行）。",
  input: TaskStopInput,
  output: TaskStopOutput,
  execute: (input, _context) =>
    Effect.gen(function* () {
      const svc = yield* SubAgentService
      const registry = yield* TaskStopRegistryService

      // 获取团队信息
      const team = yield* svc
        .getTeam(input.teamId)
        .pipe(
          Effect.mapError((err: SubAgentError) =>
            ToolError.execution("task_stop", err.message, err),
          ),
        )

      if (team === undefined) {
        // 幂等：团队不存在，返回空 stopped
        return { teamId: input.teamId, stopped: [] }
      }

      // 停止单个 agent（P3-8：通过 registry 中断）
      if (input.agentId !== undefined) {
        // 校验 agentId 是 team 成员（leader 或 members）
        const isLeader = team.leader === input.agentId
        const isMember = team.members.includes(input.agentId)
        if (!isLeader && !isMember) {
          return {
            teamId: input.teamId,
            stopped: [{ agentId: input.agentId, status: "not-found" }],
          }
        }

        // 调用 registry 中断 agent（若有 Fiber 则真实中断，否则仅状态标记）
        const result = yield* registry
          .interrupt(input.teamId, input.agentId)
          .pipe(
            Effect.mapError((err: SubAgentError) =>
              ToolError.execution("task_stop", err.message, err),
            ),
          )

        return {
          teamId: input.teamId,
          stopped: [
            {
              agentId: input.agentId,
              status: mapStopStatus(result.status),
            },
          ],
        }
      }

      // 停止整个 team（委托 deleteTeam）
      yield* svc
        .deleteTeam(input.teamId)
        .pipe(
          Effect.mapError((err: SubAgentError) =>
            ToolError.execution("task_stop", err.message, err),
          ),
        )

      // 返回所有成员的停止状态
      const allMembers = [team.leader, ...team.members]
      return {
        teamId: input.teamId,
        stopped: allMembers.map((agentId) => ({ agentId, status: "stopped" })),
      }
    }) as Effect.Effect<
      Schema.Schema.Type<typeof TaskStopOutput>,
      ToolError,
      unknown
    >,
})
