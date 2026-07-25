// TaskStop 工具 — 停止 agent / task（Task 26.5）。
//
// 对标 langcli TaskStop：停止某个 agent 或整个 team。
//
// 设计要点：
// - 使用 V2 Tool.make 工厂创建
// - agentId 省略时停止整个 team（委托 SubAgentService.deleteTeam，标记 disbanded）
// - agentId 指定时停止单个 agent（service 暂不支持，标注 TODO 用 coordinator 实现）
// - 返回 stopped 数组（含每个 agent 的停止状态）
import { Effect, Schema } from "effect"
import { Tool, ToolError, type ToolV2 } from "@codepilot/tool"
import { SubAgentService } from "../../subagent/service"
import { SubAgentError } from "../../subagent/types"

// ============================================================================
// Schema 定义
// ============================================================================

const TaskStopInput = Schema.Struct({
  teamId: Schema.String.annotations({ description: "团队 ID" }),
  agentId: Schema.optional(Schema.String).annotations({
    description: "要停止的 agent ID（省略时停止整个团队）",
  }),
}).annotations({ identifier: "TaskStopInput" })

const StoppedEntry = Schema.Struct({
  agentId: Schema.String.annotations({ description: "Agent ID" }),
  status: Schema.String.annotations({
    description: "停止状态：stopped / not-found / not-implemented",
  }),
})

const TaskStopOutput = Schema.Struct({
  teamId: Schema.String.annotations({ description: "团队 ID" }),
  stopped: Schema.Array(StoppedEntry).annotations({
    description: "各 agent 的停止结果列表",
  }),
}).annotations({ identifier: "TaskStopOutput" })

// ============================================================================
// 工具定义
// ============================================================================

/**
 * TaskStop 工具 — 停止 agent 或整个团队。
 *
 * 行为：
 * - agentId 省略：停止整个 team（委托 deleteTeam，标记 disbanded）
 *   返回 leader + 所有 members 的停止状态
 * - agentId 指定：停止单个 agent
 *   TODO: SubAgentService 暂不支持停止单个 agent（需要 coordinator 调度），
 *   当前返回 status="not-implemented"
 *
 * 幂等：team 不存在时返回 stopped=[]（不报错）。
 */
export const taskStopTool: ToolV2<
  Schema.Schema.Type<typeof TaskStopInput>,
  Schema.Schema.Type<typeof TaskStopOutput>
> = Tool.make({
  name: "task_stop",
  description:
    "停止团队中指定 agent，或停止整个团队（agentId 省略时）。" +
    "停止团队会标记为 disbanded，无法再发送消息。",
  input: TaskStopInput,
  output: TaskStopOutput,
  execute: (input, _context) =>
    Effect.gen(function* () {
      const svc = yield* SubAgentService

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

      // 停止单个 agent（TODO: service 暂不支持）
      if (input.agentId !== undefined) {
        // TODO: SubAgentService 暂不支持停止单个 agent。
        // 未来实现方案：通过 coordinator 向目标 agent 发送 stop 指令，
        // 或在 ActiveTrackerService 中移除该 agent 的运行追踪。
        return {
          teamId: input.teamId,
          stopped: [{ agentId: input.agentId, status: "not-implemented" }],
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
