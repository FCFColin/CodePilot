// TeamDelete 工具 — 删除多智能体团队（Task 26.2）。
//
// 对标 langcli TeamDeleteTool：删除指定 team（幂等）。
//
// 设计要点：
// - 使用 V2 Tool.make 工厂创建
// - 幂等语义：team 不存在时返回 deleted=false（不报错）
// - team 已解散时返回 deleted=true（service 内部幂等）
// - 委托 SubAgentService.deleteTeam
import { Effect, Schema } from "effect"
import { Tool, ToolError, type ToolV2 } from "@codepilot/tool"
import { SubAgentService } from "../../subagent/service"
import { SubAgentError } from "../../subagent/types"

// ============================================================================
// Schema 定义
// ============================================================================

const TeamDeleteInput = Schema.Struct({
  teamId: Schema.String.annotations({ description: "要删除的团队 ID" }),
}).annotations({ identifier: "TeamDeleteInput" })

const TeamDeleteOutput = Schema.Struct({
  teamId: Schema.String.annotations({ description: "团队 ID" }),
  deleted: Schema.Boolean.annotations({ description: "是否已删除（团队不存在时为 false）" }),
}).annotations({ identifier: "TeamDeleteOutput" })

// ============================================================================
// 工具定义
// ============================================================================

/**
 * TeamDelete 工具 — 删除指定团队（幂等）。
 *
 * 幂等语义：
 * - team 存在且 active → 标记 disbanded，返回 deleted=true
 * - team 已 disbanded → 无操作，返回 deleted=true
 * - team 不存在 → 返回 deleted=false（不报错，实现幂等）
 *
 * 委托 SubAgentService.deleteTeam（service 对 disbanded 幂等），
 * 工具层额外捕获 "Team not found" 错误转为 deleted=false。
 */
export const teamDeleteTool: ToolV2<
  Schema.Schema.Type<typeof TeamDeleteInput>,
  Schema.Schema.Type<typeof TeamDeleteOutput>
> = Tool.make({
  name: "team_delete",
  description:
    "删除指定团队（幂等）。团队不存在时返回 deleted=false，不报错。" +
    "已解散的团队再次删除返回 deleted=true。",
  input: TeamDeleteInput,
  output: TeamDeleteOutput,
  execute: (input, _context) =>
    Effect.gen(function* () {
      const svc = yield* SubAgentService

      const result = yield* svc
        .deleteTeam(input.teamId)
        .pipe(
          Effect.map(() => ({ teamId: input.teamId, deleted: true })),
          Effect.catchTag("SubAgentError", (err: SubAgentError) =>
            // Team not found → 幂等返回 deleted=false
            err.message.includes("Team not found")
              ? Effect.succeed({ teamId: input.teamId, deleted: false })
              : Effect.fail(ToolError.execution("team_delete", err.message, err)),
          ),
        )

      return result
    }) as Effect.Effect<
      Schema.Schema.Type<typeof TeamDeleteOutput>,
      ToolError,
      unknown
    >,
})
