// SubAgentService — 子代理编排核心服务（全盘 Effect-TS / ADR-024）。
//
//           + codepilot/subagent/tracker.py(ActiveTracker)
//           + codepilot/subagent/registry.py(SubagentRegistry)
//
// 设计要点：
// - SubAgentService: 主编排服务，提供 spawn / spawnParallel（对应 Python SubAgentOrchestrator）
// - ActiveTrackerService: 追踪运行中子代理（对应 Python ActiveTracker，threading.Lock → Ref）
//   → core-internal-cleanup-v1 D6-A 拆分至 `./active-tracker.ts`
// - SubagentRegistryService: 注册表（对应 Python SubagentRegistry + get_default/set_default）
//   → core-internal-cleanup-v1 D6-A 拆分至 `./subagent-registry.ts`
//
// 本文件保留：SubAgentService 类 + Task 22 团队/消息/coordinator 类型与实现
// （makeTeamMessageMethods）。
// ActiveTrackerService / SubagentRegistryService 通过 re-export 暴露，保持向后兼容
// （现有 `from "./service"` 调用方无需改 import）。
//
// Live Layer 实现已迁移至 `./coordinator.ts`（makeSubAgentOrchestratorLive），
// 本文件仅保留 SubAgentService 接口 + makeTeamMessageMethods 辅助构造器。
//
// 并行执行：Python asyncio.gather → Effect.forEach(tasks, fn, { concurrency: "unbounded" })
// （来源：T4.1-asyncio-to-effect.md 第一节 + 第四节 4.2「典型重构模式」）
//
// 状态管理：Python threading.Lock → Effect Ref（Fiber 安全的原子引用）
// （来源：T4.1-asyncio-to-effect.md 第一节「asyncio.Lock → Semaphore.make(1) / Ref」）
//
// Task 22 扩展（团队 + 消息 + coordinator）：
// - 新增 Team / AgentId / AgentMessage / CoordinateResult 类型
// - 扩展 SubAgentService 接口：createTeam / deleteTeam / listTeams / getTeam
//   + sendMessage / getMessages + coordinate
// - 新增 makeTeamMessageMethods 辅助构造器（供 makeSubAgentOrchestratorLive 复用，避免重复实现）
// - coordinate 为 stub（Task 23 实现具体任务分解 + 并行调度 + 结果汇总）
import { Context, Effect, Ref, type Scope } from "effect"
import type { ToolRequirements } from "@codepilot/tool"
import { SubAgentError } from "./types"
import type {
  SubAgentResult,
  SubAgentTask,
} from "./types"
import type { AgentDefinition } from "../agent/agent-registry"
import type {
  CoordinationReport,
  CoordinatorDelegate,
} from "./coordinator"
// codebase-deep-slim-v2 Task 3.2：ActiveTrackerService / SubagentRegistryService
// 已合并至 `./teammate.ts`，此处 re-export 保持现有调用方 `from "./service"` import 不破坏。
export { ActiveTrackerService } from "./teammate"
export { SubagentRegistryService } from "./teammate"
// SubAgentService 接口签名（spawn/spawnParallel 的 R 通道）引用 ActiveTrackerService，
// 需在当前模块作用域 import（re-export 不引入当前作用域）。
import { ActiveTrackerService } from "./teammate"

// ============================================================================
// Task 22 新增类型：团队 / 消息 / coordinator
// ============================================================================

/**
 * Agent 实例 ID（对应 langcli agentId）。
 *
 * 主 Agent 和子 Agent 均用此类型标识。当前为 string 别名（对应
 * langcli `agentId`），Task 25 改造 AgentRegistry 时可能强化为 branded type。
 */
export type AgentId = string

/**
 * 团队（对应 langcli Team + TeamSummary）。
 *
 * 由 createTeam 创建，包含一个 leader 和若干 members。
 * deleteTeam 标记 status="disbanded"（不立即删除，便于历史查询）。
 *
 * 状态机：active → disbanded（单向，不可恢复）。
 */
export interface Team {
  /** 团队唯一标识（crypto.randomUUID 生成）。 */
  readonly id: string
  /** 团队名称（用户可读，不要求唯一）。 */
  readonly name: string
  /** Leader agent id（团队创建者，通常是主 Agent）。 */
  readonly leader: AgentId
  /** 成员 agent id 列表（worker + observer，不含 leader）。 */
  readonly members: ReadonlyArray<AgentId>
  /** 创建时间戳（Date.now() 毫秒）。 */
  readonly createdAt: number
  /** 团队状态：active=活跃 / disbanded=已解散。 */
  readonly status: "active" | "disbanded"
}

/**
 * Agent 间消息（对应 langcli TeammateMessage）。
 *
 * 由 sendMessage 创建，支持点对点（to=AgentId）和广播（to="broadcast"）。
 * 消息持久化在 Ref<Map<agentId, AgentMessage[]>> 中，每个 agent 拥有独立 inbox。
 */
export interface AgentMessage {
  /** 消息唯一标识（crypto.randomUUID 生成）。 */
  readonly id: string
  /** 发送者 agent id。 */
  readonly from: AgentId
  /** 接收者：AgentId=点对点 / "broadcast"=广播给团队所有成员（不含自己）。 */
  readonly to: AgentId | "broadcast"
  /** 所属团队 ID。 */
  readonly teamId: string
  /** 消息文本内容。 */
  readonly content: string
  /** 发送时间戳（Date.now() 毫秒）。 */
  readonly timestamp: number
  /** 是否已投递到接收者 inbox（广播时所有接收者都写入后才标记 true）。 */
  readonly delivered: boolean
}

/**
 * coordinator 模式返回（Task 23 实现具体逻辑）。
 *
 * coordinate 方法接收一个高层任务，分解为若干子任务并分配给团队成员，
 * 收集执行结果后返回汇总。当前为 stub（返回空数组），Task 23 实现：
 * - manual 模式：使用用户提供的 subtasks 直接分配
 * - auto 模式：coordinator agent 自动分解任务（调用 LLM）
 * - 并行调度：Effect.forEach + concurrency:"unbounded"
 * - 结果汇总：收集所有子任务结果并生成 summary
 */
export interface CoordinateResult {
  /** 团队 ID。 */
  readonly teamId: string
  /** 子任务列表（含分配的 assignee）。 */
  readonly subtasks: ReadonlyArray<{
    readonly id: string
    readonly description: string
    readonly assignee: AgentId
  }>
  /** 子任务执行结果。 */
  readonly results: ReadonlyArray<{
    readonly subtaskId: string
    readonly status: "success" | "failed"
    readonly output?: string
  }>
  /** 汇总摘要（coordinator 生成）。 */
  readonly summary: string
}

// ============================================================================
// SubAgentService — 子代理编排服务（对应 Python SubAgentOrchestrator）
// ============================================================================

/**
 * SubAgentService — 子代理编排核心服务。
 *
 * 管理子代理的创建、配置和并行执行。
 * 子 Agent 复用 AgentLoopService 但使用独立的配置（工具池、system prompt、限额）。
 *
 * Task 22 扩展：新增团队生命周期（createTeam/deleteTeam/listTeams/getTeam）
 * + 消息传递（sendMessage/getMessages）+ coordinator 模式接口（coordinate）。
 *
 * 用法：
 * ```ts
 * const svc = yield* SubAgentService
 * // 单任务
 * const result = yield* svc.spawn({ task: "查找所有 TODO 注释" })
 * // 并行多任务
 * const results = yield* svc.spawnParallel([
 *   { task: "分析模块A" },
 *   { task: "分析模块B" },
 * ])
 * // 创建团队
 * const team = yield* svc.createTeam({ name: "research-team", leader: "agent-1" })
 * // 发送消息
 * yield* svc.sendMessage({ from: "agent-1", to: "broadcast", teamId: team.id, content: "hi" })
 * // coordinator 模式（Task 23 实现）
 * const result = yield* svc.coordinate({ teamId: team.id, task: "重构模块X" })
 * ```
 *
 * spawnParallel 内部使用 Effect.forEach 并行执行（等价 Python asyncio.gather），
 * 结果按输入顺序返回。
 *
 * 设计模式：spawn/spawnParallel 的 R 包含 ActiveTrackerService，在调用时解析
 * （与 AgentLoopService.run 的 R=SessionStore 模式一致）。
 * Layer 本身无构建时依赖，Layer.merge(SubAgentLive, ActiveTrackerLive) 即可装配。
 */
export class SubAgentService extends Context.Tag("SubAgentService")<
  SubAgentService,
  {
    /**
     * 执行单个子代理任务（对应 Python SubAgentOrchestrator.spawn）。
     *
     * 内部捕获 agent loop 错误并转为 SubAgentResult(success=false)，
     * 与 Python 版语义一致。SubAgentError 仅用于配置错误等不可恢复场景。
     *
     * 依赖 ActiveTrackerService（运行时追踪子代理状态）。
     */
    readonly spawn: (
      task: SubAgentTask,
    ) => Effect.Effect<SubAgentResult, SubAgentError, ActiveTrackerService | ToolRequirements | Scope.Scope>

    /**
     * 并行执行多个子代理任务（对应 Python SubAgentOrchestrator.spawn_parallel）。
     *
     * 使用 Effect.forEach + concurrency:"unbounded" 实现并行（等价 asyncio.gather）。
     * 所有子代理同时启动，结果按输入顺序返回。
     * 空数组返回空数组。
     *
     * 依赖 ActiveTrackerService（运行时追踪子代理状态）。
     */
    readonly spawnParallel: (
      tasks: ReadonlyArray<SubAgentTask>,
    ) => Effect.Effect<
      ReadonlyArray<SubAgentResult>,
      SubAgentError,
      ActiveTrackerService | ToolRequirements | Scope.Scope
    >

    // ------------------------------------------------------------------------
    // Task 22 新增：团队生命周期
    // ------------------------------------------------------------------------

    /**
     * 创建团队（对应 langcli Team 创建）。
     *
     * 生成 teamId（crypto.randomUUID），写入内部 Ref<Map<teamId, Team>>。
     * 团队创建后 status="active"，leader + members 共同组成成员列表。
     */
    readonly createTeam: (opts: {
      readonly name: string
      readonly leader: AgentId
      readonly members?: ReadonlyArray<AgentId>
    }) => Effect.Effect<Team, SubAgentError>

    /**
     * 解散团队（标记 status="disbanded"，不立即删除）。
     *
     * 保留团队记录便于历史消息查询（getMessages 仍可读取 disbanded 团队的消息）。
     * 已解散的团队不能再 sendMessage。
     */
    readonly deleteTeam: (teamId: string) => Effect.Effect<void, SubAgentError>

    /**
     * 列出所有 active 团队（不含 disbanded）。
     */
    readonly listTeams: () => Effect.Effect<readonly Team[], SubAgentError>

    /**
     * 按团队 ID 查找（含 disbanded，便于历史查询）。
     * 未找到返回 undefined。
     */
    readonly getTeam: (teamId: string) => Effect.Effect<Team | undefined, SubAgentError>

    // ------------------------------------------------------------------------
    // Task 22 新增：消息传递
    // ------------------------------------------------------------------------

    /**
     * 发送消息（对应 langcli SendMessageTool）。
     *
     * - to=AgentId：点对点，写入目标 agent 的 inbox
     * - to="broadcast"：广播，写入团队所有成员（不含发送者）的 inbox
     *
     * 团队不存在或已解散时失败。返回带 delivered=true 的消息快照。
     */
    readonly sendMessage: (opts: {
      readonly from: AgentId
      readonly to: AgentId | "broadcast"
      readonly teamId: string
      readonly content: string
    }) => Effect.Effect<AgentMessage, SubAgentError>

    /**
     * 读取 agent 的消息 inbox（对应 langcli readMailbox）。
     *
     * 可选过滤：teamId（按团队过滤）/ since（时间戳之后）。
     * 不删除消息（peek 语义），消息保留在 Ref 中供多次读取。
     */
    readonly getMessages: (
      agentId: AgentId,
      opts?: {
        readonly teamId?: string
        readonly since?: number
      },
    ) => Effect.Effect<readonly AgentMessage[], SubAgentError>

    // ------------------------------------------------------------------------
    // Task 22 新增：coordinator 模式接口（Task 23 实现具体逻辑）
    // ------------------------------------------------------------------------

    /**
     * coordinator 模式：任务分解 + 并行调度 + 结果汇总（Task 23 实现）。
     *
     * - decomposition="manual"：使用 subtasks 数组直接分配（用户指定子任务）
     * - decomposition="auto"：coordinator agent 自动分解（按规则拆分子目标 + 能力匹配）
     *
     * 实现路径（Task 23）：
     * 1. 任务分解（makeTeamMessageMethods 委托给 CoordinatorService.decompose）
     * 2. 子任务分配给团队成员（按 capabilities 匹配 + 拓扑排序）
     * 3. 并行执行（Effect.all + concurrency:"unbounded" + 失败传播）
     * 4. 结果汇总 + summary 生成
     *
     * R 通道包含 ToolRequirements | Scope.Scope（CoordinatorService.schedule 执行子任务需要的依赖）。
     * makeSubAgentOrchestratorLive 注入 coordinatorDelegate 后走真实分支（R 由调用方提供）。
     */
    readonly coordinate: (opts: {
      readonly teamId: string
      readonly task: string
      readonly decomposition?: "manual" | "auto"
      readonly subtasks?: readonly string[]
    }) => Effect.Effect<CoordinateResult, SubAgentError, ToolRequirements | Scope.Scope>
  }
>() {}

// ============================================================================
// Task 22: 团队 / 消息 / coordinator 方法构造器
// ============================================================================

/**
 * 构造团队生命周期 + 消息传递 + coordinator 方法实现。
 *
 * 从 Ref<Map<teamId, Team>> + Ref<Map<agentId, AgentMessage[]>> 构建方法集合，
 * 供 makeSubAgentOrchestratorLive（生产 Live）复用，避免重复实现。
 *
 * 状态管理：
 * - teamsRef: teamId → Team（含 disbanded 团队，便于历史查询）
 * - messagesRef: agentId → AgentMessage[]（每个 agent 的 inbox）
 *
 * 并发安全：Ref 是 Fiber 安全的原子引用，Ref.update 为原子操作。
 *
 * Task 23 扩展：新增可选 coordinatorDelegate 参数。
 * - 传入时：coordinate 方法委托给 Coordinator Service（任务分解 + 并行调度 + 结果汇总）
 * - 未传入时：coordinate 保持 stub（无 spawn 能力，不委托）
 */
export function makeTeamMessageMethods(
  teamsRef: Ref.Ref<Map<string, Team>>,
  messagesRef: Ref.Ref<Map<string, AgentMessage[]>>,
  coordinatorDelegate?: CoordinatorDelegate,
): {
  readonly createTeam: (opts: {
    readonly name: string
    readonly leader: AgentId
    readonly members?: ReadonlyArray<AgentId>
  }) => Effect.Effect<Team, SubAgentError>
  readonly deleteTeam: (teamId: string) => Effect.Effect<void, SubAgentError>
  readonly listTeams: () => Effect.Effect<readonly Team[], SubAgentError>
  readonly getTeam: (teamId: string) => Effect.Effect<Team | undefined, SubAgentError>
  readonly sendMessage: (opts: {
    readonly from: AgentId
    readonly to: AgentId | "broadcast"
    readonly teamId: string
    readonly content: string
  }) => Effect.Effect<AgentMessage, SubAgentError>
  readonly getMessages: (
    agentId: AgentId,
    opts?: {
      readonly teamId?: string
      readonly since?: number
    },
  ) => Effect.Effect<readonly AgentMessage[], SubAgentError>
  readonly coordinate: (opts: {
    readonly teamId: string
    readonly task: string
    readonly decomposition?: "manual" | "auto"
    readonly subtasks?: readonly string[]
  }) => Effect.Effect<CoordinateResult, SubAgentError, ToolRequirements | Scope.Scope>
} {
  const createTeam = (opts: {
    readonly name: string
    readonly leader: AgentId
    readonly members?: ReadonlyArray<AgentId>
  }): Effect.Effect<Team, SubAgentError> =>
    Effect.gen(function* () {
      const teamId = crypto.randomUUID()
      const team: Team = {
        id: teamId,
        name: opts.name,
        leader: opts.leader,
        members: opts.members ?? [],
        createdAt: Date.now(),
        status: "active",
      }
      yield* Ref.update(teamsRef, (map) => {
        const next = new Map(map)
        next.set(teamId, team)
        return next
      })
      return team
    })

  const deleteTeam = (teamId: string): Effect.Effect<void, SubAgentError> =>
    Effect.gen(function* () {
      const map = yield* Ref.get(teamsRef)
      const team = map.get(teamId)
      if (team === undefined) {
        return yield* Effect.fail(
          new SubAgentError({ message: `Team not found: ${teamId}`, teamId }),
        )
      }
      if (team.status === "disbanded") {
        // 幂等：已解散的团队再次 delete 不报错
        return
      }
      yield* Ref.update(teamsRef, (m) => {
        const next = new Map(m)
        next.set(teamId, { ...team, status: "disbanded" })
        return next
      })
    })

  const listTeams = (): Effect.Effect<readonly Team[], SubAgentError> =>
    Effect.gen(function* () {
      const map = yield* Ref.get(teamsRef)
      return Array.from(map.values()).filter((t) => t.status === "active")
    })

  const getTeam = (teamId: string): Effect.Effect<Team | undefined, SubAgentError> =>
    Effect.gen(function* () {
      const map = yield* Ref.get(teamsRef)
      return map.get(teamId)
    })

  const sendMessage = (opts: {
    readonly from: AgentId
    readonly to: AgentId | "broadcast"
    readonly teamId: string
    readonly content: string
  }): Effect.Effect<AgentMessage, SubAgentError> =>
    Effect.gen(function* () {
      const map = yield* Ref.get(teamsRef)
      const team = map.get(opts.teamId)
      if (team === undefined) {
        return yield* Effect.fail(
          new SubAgentError({
            message: `Team not found: ${opts.teamId}`,
            teamId: opts.teamId,
          }),
        )
      }
      if (team.status === "disbanded") {
        return yield* Effect.fail(
          new SubAgentError({
            message: `Team is disbanded: ${opts.teamId}`,
            teamId: opts.teamId,
          }),
        )
      }

      const messageId = crypto.randomUUID()
      const message: AgentMessage = {
        id: messageId,
        from: opts.from,
        to: opts.to,
        teamId: opts.teamId,
        content: opts.content,
        timestamp: Date.now(),
        delivered: false,
      }

      // 确定接收者列表（广播时不含发送者自己）
      const recipients: AgentId[] =
        opts.to === "broadcast"
          ? [team.leader, ...team.members].filter((id) => id !== opts.from)
          : [opts.to]

      // 写入每个接收者的 inbox
      for (const recipientId of recipients) {
        yield* Ref.update(messagesRef, (m) => {
          const next = new Map(m)
          const inbox = next.get(recipientId) ?? []
          next.set(recipientId, [...inbox, message])
          return next
        })
      }

      return { ...message, delivered: true }
    })

  const getMessages = (
    agentId: AgentId,
    opts?: {
      readonly teamId?: string
      readonly since?: number
    },
  ): Effect.Effect<readonly AgentMessage[], SubAgentError> =>
    Effect.gen(function* () {
      const m = yield* Ref.get(messagesRef)
      const inbox = m.get(agentId) ?? []
      return inbox.filter((msg) => {
        if (opts?.teamId !== undefined && msg.teamId !== opts.teamId) return false
        if (opts?.since !== undefined && msg.timestamp < opts.since) return false
        return true
      })
    })

  // Task 23: coordinate 委托给 Coordinator Service（若提供 coordinatorDelegate）
  // - coordinatorDelegate 传入时：构造 TaskDecompositionInput，调用 delegate，
  //   将 CoordinationReport 适配为 CoordinateResult 返回
  // - 未传入时：保持 stub（无 spawn 能力）
  const coordinate = (opts: {
    readonly teamId: string
    readonly task: string
    readonly decomposition?: "manual" | "auto"
    readonly subtasks?: readonly string[]
  }): Effect.Effect<CoordinateResult, SubAgentError, ToolRequirements | Scope.Scope> =>
    Effect.gen(function* () {
      const map = yield* Ref.get(teamsRef)
      const team = map.get(opts.teamId)
      if (team === undefined) {
        return yield* Effect.fail(
          new SubAgentError({
            message: `Team not found: ${opts.teamId}`,
            teamId: opts.teamId,
          }),
        )
      }

      // 无 delegate：保持 stub（默认 Live 无 spawn 能力）
      if (coordinatorDelegate === undefined) {
        return {
          teamId: opts.teamId,
          subtasks: [],
          results: [],
          summary:
            `[coordinate stub] No coordinator delegate provided. ` +
            `Team: ${team.name}, Task: ${opts.task}, ` +
            `Decomposition: ${opts.decomposition ?? "auto"}`,
        }
      }

      // 构造 availableAgents：leader（含 coordination 能力）+ members（worker）
      const availableAgents: AgentDefinition[] = [
        {
          id: team.leader,
          name: team.leader,
          description: "Team leader",
          systemPrompt: "",
          teamRole: "leader",
          canCoordinate: true,
          capabilities: ["coordination", "task-decomposition", "result-aggregation"],
        },
        ...team.members.map(
          (id): AgentDefinition => ({
            id,
            name: id,
            description: "Team worker",
            systemPrompt: "",
            teamRole: "worker",
          }),
        ),
      ]

      // 构造 task：
      // - manual 模式：用 subtasks 数组拼接（句号分隔），让 decompose 分割为子目标
      // - auto 模式：直接用 opts.task
      const task =
        opts.decomposition === "manual" && opts.subtasks && opts.subtasks.length > 0
          ? opts.subtasks.join("。 ")
          : opts.task

      // 委托给 Coordinator Service
      const report: CoordinationReport = yield* coordinatorDelegate({
        task,
        availableAgents,
      })

      // 适配 CoordinationReport → CoordinateResult
      // - subtasks: SubTask → { id, description, assignee }
      // - results: SubTaskResult → { subtaskId, status, output? }
      //   status 映射：success→success / failure→failed / skipped→failed
      return {
        teamId: opts.teamId,
        subtasks: report.subtasks.map((st) => ({
          id: st.id,
          description: st.goal,
          assignee: st.assignedAgentId,
        })),
        results: report.results.map((r) => ({
          subtaskId: r.subTaskId,
          status: r.status === "success" ? "success" : ("failed" as const),
          output: r.output,
        })),
        summary: report.summary,
      }
    })

  return { createTeam, deleteTeam, listTeams, getTeam, sendMessage, getMessages, coordinate }
}
