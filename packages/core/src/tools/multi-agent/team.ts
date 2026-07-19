// Team 生命周期工具集合 — team_create（创建）+ team_delete（删除）。
//
// 对标 langcli TeamCreateTool / TeamDeleteTool：成对的团队生命周期管理。
//
// 设计要点：
// - 两个工具均使用 V2 Tool.make 工厂创建（opaque ToolV2）
// - execute 内部通过 `yield* SubAgentService` 从 Effect Context 解析服务
// - team_create：withCoordinator=true 时用内置 coordinator 作为 leader；
//   agents 数组按 role 拆分为 leader + members
// - team_delete：幂等语义（不存在时返回 deleted=false，不报错；
//   已解散团队再次删除返回 deleted=true）
import { Effect, Schema } from "effect"
import { Tool, ToolError, type ToolV2 } from "@codepilot/tool"
import { SubAgentService } from "../../subagent/service"
import { SubAgentError } from "../../subagent/types"
import { BUILTIN_COORDINATOR_AGENT } from "../../agent/agent-registry"

// ============================================================================
// Schema 定义
// ============================================================================

// --- team_create ---

const TeamCreateInput = Schema.Struct({
  name: Schema.String.annotations({ description: "团队名称（用户可读，不要求唯一）" }),
  agents: Schema.optional(
    Schema.Array(
      Schema.Struct({
        id: Schema.String.annotations({ description: "Agent ID" }),
        role: Schema.optional(
          Schema.Literal("leader", "worker", "observer", "standalone"),
        ).annotations({ description: "团队角色（默认 standalone）" }),
      }),
    ),
  ).annotations({
    description: "初始成员列表（可选，可含 leader/worker/observer 角色）",
  }),
  withCoordinator: Schema.optional(Schema.Boolean).annotations({
    description: "是否自动用内置 coordinator 作为 leader（默认 false）",
  }),
}).annotations({ identifier: "TeamCreateInput" })

const TeamCreateOutput = Schema.Struct({
  teamId: Schema.String.annotations({ description: "新创建的团队 ID" }),
  createdAt: Schema.Number.annotations({ description: "创建时间戳（毫秒）" }),
}).annotations({ identifier: "TeamCreateOutput" })

// --- team_delete ---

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
 * TeamCreate 工具 — 创建一个多智能体团队。
 *
 * 行为：
 * 1. withCoordinator=true → leader = 内置 coordinator agent
 * 2. agents 数组中 role=leader 的作为 leader（若 withCoordinator 未指定）
 * 3. 其余 agents 作为 members
 * 4. 若无 leader 来源，返回 validation 错误
 *
 * 委托 SubAgentService.createTeam。
 *
 * 注意：execute 内部通过 `yield* SubAgentService` 从 Effect Context 解析服务。
 * Tool.make 的 execute 签名要求 R=unknown，这里用类型断言（运行时由
 * MultiAgentToolsLayer 装配保证 SubAgentService 可用）。
 */
export const teamCreateTool: ToolV2<
  Schema.Schema.Type<typeof TeamCreateInput>,
  Schema.Schema.Type<typeof TeamCreateOutput>
> = Tool.make({
  name: "team_create",
  description:
    "创建一个多智能体团队。可指定初始成员列表（含角色：leader/worker/observer）" +
    "和是否使用内置 coordinator 作为 leader。返回 teamId 和创建时间戳。",
  input: TeamCreateInput,
  output: TeamCreateOutput,
  execute: (input, _context) =>
    Effect.gen(function* () {
      const svc = yield* SubAgentService

      // 解析 leader：withCoordinator 优先，其次从 agents 中找 role=leader
      let leader: string | undefined
      const members: string[] = []

      if (input.withCoordinator === true) {
        leader = BUILTIN_COORDINATOR_AGENT.id
      }

      if (input.agents) {
        for (const agent of input.agents) {
          if (agent.role === "leader" && leader === undefined) {
            leader = agent.id
          } else if (agent.id !== leader) {
            members.push(agent.id)
          }
        }
      }

      if (leader === undefined) {
        return yield* Effect.fail(
          ToolError.validation(
            "team_create",
            "必须指定 leader：通过 agents 中 role=leader，或 withCoordinator=true",
          ),
        )
      }

      const team = yield* svc
        .createTeam({ name: input.name, leader, members })
        .pipe(
          Effect.mapError((err: SubAgentError) =>
            ToolError.execution("team_create", err.message, err),
          ),
        )

      return { teamId: team.id, createdAt: team.createdAt }
    }) as Effect.Effect<
      Schema.Schema.Type<typeof TeamCreateOutput>,
      ToolError,
      unknown
    >,
})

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
