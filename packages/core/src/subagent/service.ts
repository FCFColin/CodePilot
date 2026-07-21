// SubAgentService — 子代理编排核心服务（全盘 Effect-TS / ADR-024）。
//
// 本文件保留：SubAgentService 类 + Task 22 团队/消息/coordinator 类型与实现
// （makeTeamMessageMethods）。
// ActiveTrackerService / SubagentRegistryService 通过 re-export 暴露，保持向后兼容
// （现有 `from "./service"` 调用方无需改 import）。
// Live Layer 实现已迁移至 `./coordinator.ts`（makeSubAgentOrchestratorLive）。
//
// 并行执行：Python asyncio.gather → Effect.forEach(tasks, fn, { concurrency: "unbounded" })
// 状态管理：Python threading.Lock → Effect Ref（Fiber 安全的原子引用）
import { Context, Effect, Ref, type Scope } from 'effect';
import type { ToolRequirements } from '@codepilot/tool';
import { SubAgentError } from './types';
import type { SubAgentResult, SubAgentTask } from './types';
import type { AgentDefinition } from '../agent/agent-registry';
import type { CoordinationReport, CoordinatorDelegate } from './coordinator';
// codebase-deep-slim-v2 Task 3.2：ActiveTrackerService / SubagentRegistryService
// 已合并至 `./teammate.ts`，此处 re-export 保持现有调用方 `from "./service"` import 不破坏。
export { ActiveTrackerService } from './teammate';
export { SubagentRegistryService } from './teammate';
// SubAgentService 接口签名（spawn/spawnParallel 的 R 通道）引用 ActiveTrackerService，
// 需在当前模块作用域 import（re-export 不引入当前作用域）。
import { ActiveTrackerService } from './teammate';

/** Agent 实例 ID（主 Agent 和子 Agent 均用此类型标识）。 */
export type AgentId = string;

/**
 * 团队（对应 langcli Team + TeamSummary）。
 * 由 createTeam 创建，deleteTeam 标记 status="disbanded"（不立即删除，便于历史查询）。
 * 状态机：active → disbanded（单向，不可恢复）。
 */
export interface Team {
  readonly id: string;
  readonly name: string;
  readonly leader: AgentId;
  readonly members: ReadonlyArray<AgentId>;
  readonly createdAt: number;
  readonly status: 'active' | 'disbanded';
}

/**
 * Agent 间消息（对应 langcli TeammateMessage）。
 * 持久化在 Ref<Map<agentId, AgentMessage[]>>，每个 agent 拥有独立 inbox。
 */
export interface AgentMessage {
  readonly id: string;
  readonly from: AgentId;
  /** AgentId=点对点 / "broadcast"=广播给团队所有成员（不含自己）。 */
  readonly to: AgentId | 'broadcast';
  readonly teamId: string;
  readonly content: string;
  readonly timestamp: number;
  readonly delivered: boolean;
}

/**
 * coordinator 模式返回。coordinate 方法接收高层任务，
 * 分解为若干子任务并分配给团队成员，收集执行结果后返回汇总。
 */
export interface CoordinateResult {
  readonly teamId: string;
  readonly subtasks: ReadonlyArray<{
    readonly id: string;
    readonly description: string;
    readonly assignee: AgentId;
  }>;
  readonly results: ReadonlyArray<{
    readonly subtaskId: string;
    readonly status: 'success' | 'failed';
    readonly output?: string;
  }>;
  readonly summary: string;
}

/**
 * SubAgentService — 子代理编排核心服务。
 * 管理子代理的创建、配置和并行执行。
 * 子 Agent 复用 AgentLoopService 但使用独立的配置（工具池、system prompt、限额）。
 * Task 22 扩展：新增团队生命周期 + 消息传递 + coordinator 模式接口。
 *
 * spawn/spawnParallel 的 R 包含 ActiveTrackerService，在调用时解析
 * （与 AgentLoopService.run 的 R=SessionStore 模式一致）。
 */
export class SubAgentService extends Context.Tag('SubAgentService')<
  SubAgentService,
  {
    /** 执行单个子代理任务（对应 Python SubAgentOrchestrator.spawn）。 */
    readonly spawn: (
      task: SubAgentTask,
    ) => Effect.Effect<
      SubAgentResult,
      SubAgentError,
      ActiveTrackerService | ToolRequirements | Scope.Scope
    >;
    /** 并行执行多个子代理任务（Effect.forEach + concurrency:"unbounded"）。 */
    readonly spawnParallel: (
      tasks: ReadonlyArray<SubAgentTask>,
    ) => Effect.Effect<
      ReadonlyArray<SubAgentResult>,
      SubAgentError,
      ActiveTrackerService | ToolRequirements | Scope.Scope
    >;
    /** 创建团队（生成 teamId，status="active"）。 */
    readonly createTeam: (opts: {
      readonly name: string;
      readonly leader: AgentId;
      readonly members?: ReadonlyArray<AgentId>;
    }) => Effect.Effect<Team, SubAgentError>;
    /** 解散团队（标记 status="disbanded"，幂等，保留记录便于历史查询）。 */
    readonly deleteTeam: (teamId: string) => Effect.Effect<void, SubAgentError>;
    /** 列出所有 active 团队（不含 disbanded）。 */
    readonly listTeams: () => Effect.Effect<readonly Team[], SubAgentError>;
    /** 按团队 ID 查找（含 disbanded，便于历史查询）。 */
    readonly getTeam: (teamId: string) => Effect.Effect<Team | undefined, SubAgentError>;
    /** 发送消息：to=AgentId 点对点 / to="broadcast" 广播给团队所有成员（不含发送者）。 */
    readonly sendMessage: (opts: {
      readonly from: AgentId;
      readonly to: AgentId | 'broadcast';
      readonly teamId: string;
      readonly content: string;
    }) => Effect.Effect<AgentMessage, SubAgentError>;
    /** 读取 agent 的消息 inbox（peek 语义，不删除）。 */
    readonly getMessages: (
      agentId: AgentId,
      opts?: {
        readonly teamId?: string;
        readonly since?: number;
      },
    ) => Effect.Effect<readonly AgentMessage[], SubAgentError>;
    /**
     * coordinator 模式：任务分解 + 并行调度 + 结果汇总。
     * - decomposition="manual"：使用 subtasks 数组直接分配
     * - decomposition="auto"：coordinator agent 自动分解（按规则拆分子目标 + 能力匹配）
     * R 通道包含 ToolRequirements | Scope.Scope（CoordinatorService.schedule 执行子任务需要的依赖）。
     */
    readonly coordinate: (opts: {
      readonly teamId: string;
      readonly task: string;
      readonly decomposition?: 'manual' | 'auto';
      readonly subtasks?: readonly string[];
    }) => Effect.Effect<CoordinateResult, SubAgentError, ToolRequirements | Scope.Scope>;
  }
>() {}

/**
 * 构造团队生命周期 + 消息传递 + coordinator 方法实现。
 * 从 Ref<Map<teamId, Team>> + Ref<Map<agentId, AgentMessage[]>> 构建方法集合，
 * 供 makeSubAgentOrchestratorLive（生产 Live）复用，避免重复实现。
 * 并发安全：Ref 是 Fiber 安全的原子引用，Ref.update 为原子操作。
 *
 * Task 23 扩展：新增可选 coordinatorDelegate 参数。
 * - 传入时：coordinate 方法委托给 Coordinator Service
 * - 未传入时：coordinate 保持 stub（无 spawn 能力）
 */
export function makeTeamMessageMethods(
  teamsRef: Ref.Ref<Map<string, Team>>,
  messagesRef: Ref.Ref<Map<string, AgentMessage[]>>,
  coordinatorDelegate?: CoordinatorDelegate,
): {
  readonly createTeam: (opts: {
    readonly name: string;
    readonly leader: AgentId;
    readonly members?: ReadonlyArray<AgentId>;
  }) => Effect.Effect<Team, SubAgentError>;
  readonly deleteTeam: (teamId: string) => Effect.Effect<void, SubAgentError>;
  readonly listTeams: () => Effect.Effect<readonly Team[], SubAgentError>;
  readonly getTeam: (teamId: string) => Effect.Effect<Team | undefined, SubAgentError>;
  readonly sendMessage: (opts: {
    readonly from: AgentId;
    readonly to: AgentId | 'broadcast';
    readonly teamId: string;
    readonly content: string;
  }) => Effect.Effect<AgentMessage, SubAgentError>;
  readonly getMessages: (
    agentId: AgentId,
    opts?: {
      readonly teamId?: string;
      readonly since?: number;
    },
  ) => Effect.Effect<readonly AgentMessage[], SubAgentError>;
  readonly coordinate: (opts: {
    readonly teamId: string;
    readonly task: string;
    readonly decomposition?: 'manual' | 'auto';
    readonly subtasks?: readonly string[];
  }) => Effect.Effect<CoordinateResult, SubAgentError, ToolRequirements | Scope.Scope>;
} {
  const createTeam = (opts: {
    readonly name: string;
    readonly leader: AgentId;
    readonly members?: ReadonlyArray<AgentId>;
  }): Effect.Effect<Team, SubAgentError> =>
    Effect.gen(function* () {
      const teamId = crypto.randomUUID();
      const team: Team = {
        id: teamId,
        name: opts.name,
        leader: opts.leader,
        members: opts.members ?? [],
        createdAt: Date.now(),
        status: 'active',
      };
      yield* Ref.update(teamsRef, (map) => {
        const next = new Map(map);
        next.set(teamId, team);
        return next;
      });
      return team;
    });

  const deleteTeam = (teamId: string): Effect.Effect<void, SubAgentError> =>
    Effect.gen(function* () {
      const map = yield* Ref.get(teamsRef);
      const team = map.get(teamId);
      if (team === undefined) {
        return yield* Effect.fail(
          new SubAgentError({ message: `Team not found: ${teamId}`, teamId }),
        );
      }
      if (team.status === 'disbanded') return; // 幂等
      yield* Ref.update(teamsRef, (m) => {
        const next = new Map(m);
        next.set(teamId, { ...team, status: 'disbanded' });
        return next;
      });
    });

  const listTeams = (): Effect.Effect<readonly Team[], SubAgentError> =>
    Effect.gen(function* () {
      const map = yield* Ref.get(teamsRef);
      return Array.from(map.values()).filter((t) => t.status === 'active');
    });

  const getTeam = (teamId: string): Effect.Effect<Team | undefined, SubAgentError> =>
    Effect.gen(function* () {
      const map = yield* Ref.get(teamsRef);
      return map.get(teamId);
    });

  const sendMessage = (opts: {
    readonly from: AgentId;
    readonly to: AgentId | 'broadcast';
    readonly teamId: string;
    readonly content: string;
  }): Effect.Effect<AgentMessage, SubAgentError> =>
    Effect.gen(function* () {
      const map = yield* Ref.get(teamsRef);
      const team = map.get(opts.teamId);
      if (team === undefined) {
        return yield* Effect.fail(
          new SubAgentError({ message: `Team not found: ${opts.teamId}`, teamId: opts.teamId }),
        );
      }
      if (team.status === 'disbanded') {
        return yield* Effect.fail(
          new SubAgentError({ message: `Team is disbanded: ${opts.teamId}`, teamId: opts.teamId }),
        );
      }

      const message: AgentMessage = {
        id: crypto.randomUUID(),
        from: opts.from,
        to: opts.to,
        teamId: opts.teamId,
        content: opts.content,
        timestamp: Date.now(),
        delivered: false,
      };

      // 广播时不含发送者自己
      const recipients: AgentId[] =
        opts.to === 'broadcast'
          ? [team.leader, ...team.members].filter((id) => id !== opts.from)
          : [opts.to];

      for (const recipientId of recipients) {
        yield* Ref.update(messagesRef, (m) => {
          const next = new Map(m);
          const inbox = next.get(recipientId) ?? [];
          next.set(recipientId, [...inbox, message]);
          return next;
        });
      }

      return { ...message, delivered: true };
    });

  const getMessages = (
    agentId: AgentId,
    opts?: {
      readonly teamId?: string;
      readonly since?: number;
    },
  ): Effect.Effect<readonly AgentMessage[], SubAgentError> =>
    Effect.gen(function* () {
      const m = yield* Ref.get(messagesRef);
      const inbox = m.get(agentId) ?? [];
      return inbox.filter((msg) => {
        if (opts?.teamId !== undefined && msg.teamId !== opts.teamId) return false;
        if (opts?.since !== undefined && msg.timestamp < opts.since) return false;
        return true;
      });
    });

  const coordinate = (opts: {
    readonly teamId: string;
    readonly task: string;
    readonly decomposition?: 'manual' | 'auto';
    readonly subtasks?: readonly string[];
  }): Effect.Effect<CoordinateResult, SubAgentError, ToolRequirements | Scope.Scope> =>
    Effect.gen(function* () {
      const map = yield* Ref.get(teamsRef);
      const team = map.get(opts.teamId);
      if (team === undefined) {
        return yield* Effect.fail(
          new SubAgentError({ message: `Team not found: ${opts.teamId}`, teamId: opts.teamId }),
        );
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
            `Decomposition: ${opts.decomposition ?? 'auto'}`,
        };
      }

      // 构造 availableAgents：leader（含 coordination 能力）+ members（worker）
      const availableAgents: AgentDefinition[] = [
        {
          id: team.leader,
          name: team.leader,
          description: 'Team leader',
          systemPrompt: '',
          teamRole: 'leader',
          canCoordinate: true,
          capabilities: ['coordination', 'task-decomposition', 'result-aggregation'],
        },
        ...team.members.map((id): AgentDefinition => ({
          id,
          name: id,
          description: 'Team worker',
          systemPrompt: '',
          teamRole: 'worker',
        })),
      ];

      // manual 模式：用 subtasks 数组拼接（句号分隔）；auto 模式：直接用 opts.task
      const task =
        opts.decomposition === 'manual' && opts.subtasks && opts.subtasks.length > 0
          ? opts.subtasks.join('。 ')
          : opts.task;

      const report: CoordinationReport = yield* coordinatorDelegate({ task, availableAgents });

      // 适配 CoordinationReport → CoordinateResult
      // status 映射：success→success / failure→failed / skipped→failed
      return {
        teamId: opts.teamId,
        subtasks: report.subtasks.map((st) => ({
          id: st.id,
          description: st.goal,
          assignee: st.assignedAgentId,
        })),
        results: report.results.map((r) => ({
          subtaskId: r.subTaskId,
          status: r.status === 'success' ? 'success' : ('failed' as const),
          output: r.output,
        })),
        summary: report.summary,
      };
    });

  return { createTeam, deleteTeam, listTeams, getTeam, sendMessage, getMessages, coordinate };
}
