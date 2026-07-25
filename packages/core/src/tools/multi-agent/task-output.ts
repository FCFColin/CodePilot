// TaskOutput 工具 — 查询 agent 任务输出（Task 26.4）。
//
// 对标 langcli TaskOutput：查询某个 agent 的当前输出。
//
// 设计要点：
// - 使用 V2 Tool.make 工厂创建
// - agentId 省略时返回 team 所有成员（leader + members）的输出
// - 委托 SubAgentService.getMessages 过滤整理
// - output 字段为 agent 的 inbox 消息摘要（service 无独立"任务输出"概念）
// - status: "idle"（无消息）/ "active"（有消息）
import { Effect, Schema } from "effect"
import { Tool, ToolError, type ToolV2 } from "@codepilot/tool"
import { SubAgentService } from "../../subagent/service"
import { SubAgentError } from "../../subagent/types"

// ============================================================================
// Schema 定义
// ============================================================================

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
