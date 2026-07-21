/**
 * AgentDefinition — Agent 一等公民定义类型。
 *
 * Agent 一等公民化):
 * - Agent 从隐式的 AgentModeName 升级为可定义、可加载、可切换的一等公民
 * - 每个 Agent 有自己的 systemPrompt、工具集、配置
 * - 可从文件系统加载（agents/ 目录）或由 AgentGenerator 动态生成
 *
 * 与 pipeline.ts 的关系：
 * - pipeline.ts 的 BUILTIN_ROLES（code/plan/ask）迁移为内置 Agent 定义
 * - pipeline.ts 的 getModeConfig/getRole 保留供向后兼容
 */

// ============================================================================
// TeamRole 类型 — 团队角色
// ============================================================================

/**
 * Agent 在团队中的角色。
 * - "leader"：团队领导，负责分解任务、分配工作、汇总结果（可担任 coordinator）
 * - "worker"：执行者，承接 leader 分派的子任务并返回结果
 * - "observer"：观察者，只读访问团队上下文，不执行工具调用
 * - "standalone"：独立 Agent（默认），不归属任何团队
 */
export type TeamRole = 'leader' | 'worker' | 'observer' | 'standalone';

// ============================================================================
// AgentDefinition 类型
// ============================================================================

export interface AgentDefinition {
  /** Agent 唯一标识。 */
  readonly id: string;
  /** 面向用户的名称。 */
  readonly name: string;
  /** 何时使用此 Agent 的描述（供 LLM 选择 agent 时参考）。 */
  readonly description: string;
  /** System prompt（Agent 专属）。 */
  readonly systemPrompt: string;
  /** 允许的工具名列表（undefined = 全部工具）。 */
  readonly allowedTools?: ReadonlyArray<string>;
  /** 禁止的工具名列表。 */
  readonly disallowedTools?: ReadonlyArray<string>;
  /** 最大单轮工具调用数。 */
  readonly maxToolCallsPerTurn?: number;
  /** 最大迭代次数。 */
  readonly maxIterations?: number;
  /** 是否只读（plan/ask 模式用）。 */
  readonly readOnly?: boolean;
  /**
   * 团队角色（默认 "standalone"）。
   * 标识 Agent 在多 Agent 协作中的职责定位。
   */
  readonly teamRole?: TeamRole;
  /**
   * 所属团队 ID。
   * - "standalone" 角色时为 undefined
   * - "leader" / "worker" / "observer" 角色时为团队标识
   */
  readonly teamId?: string;
  /**
   * 能力标签数组。
   * 用于 coordinator 任务分配时按能力匹配 agent（如 "code-review" / "test-generation" / "documentation"）。
   */
  readonly capabilities?: ReadonlyArray<string>;
  /**
   * 是否可担任 coordinator（任务协调者）。
   * - 仅 "leader" 角色可为 true
   * - 其他角色（worker / observer / standalone）应为 false 或 undefined
   */
  readonly canCoordinate?: boolean;
}

// ============================================================================
// 内置 Agent 定义
// ============================================================================

import {
  DEFAULT_SYSTEM_PROMPT,
  PLAN_SYSTEM_PROMPT,
  ASK_SYSTEM_PROMPT,
  MAX_TOOL_CALLS_PER_TURN,
} from './pipeline';

/** 内置 Agent 列表。 */
export const BUILTIN_AGENTS: ReadonlyArray<AgentDefinition> = [
  {
    id: 'code',
    name: 'Code',
    description: '默认编码 Agent，完整工具访问权限',
    systemPrompt: DEFAULT_SYSTEM_PROMPT,
    maxToolCallsPerTurn: MAX_TOOL_CALLS_PER_TURN,
    readOnly: false,
  },
  {
    id: 'plan',
    name: 'Plan',
    description: '计划 Agent，仅使用只读工具，用于制定方案',
    systemPrompt: PLAN_SYSTEM_PROMPT,
    maxToolCallsPerTurn: 5,
    readOnly: true,
  },
  {
    id: 'ask',
    name: 'Ask',
    description: '问答 Agent，仅使用只读工具，用于解释代码',
    systemPrompt: ASK_SYSTEM_PROMPT,
    maxToolCallsPerTurn: 10,
    readOnly: true,
  },
];

/**
 * 内置 Coordinator Agent — 团队领导角色。
 *
 * 作为多 Agent 协作的默认 coordinator：
 * - teamRole="leader"，canCoordinate=true
 * - 不加入 BUILTIN_AGENTS（保持现有内置 Agent 列表不变）
 * - 由 SubAgentService（Task 22）按需注册到 AgentRegistry
 *
 * 职责：分解任务、按能力匹配 worker、汇总子任务结果。
 */
export const BUILTIN_COORDINATOR_AGENT: AgentDefinition = {
  id: 'coordinator',
  name: 'Coordinator',
  description: '团队协调 Agent，负责分解任务、分配给具备对应能力的 worker Agent、并汇总最终结果',
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  maxToolCallsPerTurn: MAX_TOOL_CALLS_PER_TURN,
  readOnly: false,
  teamRole: 'leader',
  teamId: undefined,
  capabilities: ['coordination', 'task-decomposition', 'result-aggregation'],
  canCoordinate: true,
};

// ============================================================================
// AgentRegistry — Context.Tag Service
// ============================================================================

import { Context, Effect, Layer, Ref } from 'effect';

export class AgentRegistry extends Context.Tag('AgentRegistry')<
  AgentRegistry,
  {
    /** 根据 ID 获取 Agent 定义。 */
    readonly get: (id: string) => Effect.Effect<AgentDefinition | null, never>;
    /** 列出所有已注册的 Agent。 */
    readonly list: () => Effect.Effect<ReadonlyArray<AgentDefinition>, never>;
    /** 注册新的 Agent 定义。 */
    readonly register: (agent: AgentDefinition) => Effect.Effect<void, never>;
    /** 重新加载 Agent（从文件系统）。 */
    readonly reload: () => Effect.Effect<void, never>;
  }
>() {}

// ============================================================================
// AgentRegistry Live 实现
// ============================================================================

export const AgentRegistryLive = Layer.effect(
  AgentRegistry,
  Effect.gen(function* () {
    const agentsRef = yield* Ref.make<ReadonlyArray<AgentDefinition>>(BUILTIN_AGENTS);

    return AgentRegistry.of({
      get: (id: string) =>
        Effect.gen(function* () {
          const agents = yield* Ref.get(agentsRef);
          return agents.find((a) => a.id === id) ?? null;
        }),

      list: () =>
        Effect.gen(function* () {
          return yield* Ref.get(agentsRef);
        }),

      register: (agent: AgentDefinition) =>
        Effect.gen(function* () {
          yield* Ref.update(agentsRef, (agents) => {
            const filtered = agents.filter((a) => a.id !== agent.id);
            return [...filtered, agent];
          });
        }),

      reload: () =>
        Effect.gen(function* () {
          // 从文件系统重新加载
          // 目前仅恢复内置 Agent
          yield* Ref.set(agentsRef, BUILTIN_AGENTS);
        }),
    });
  }),
);
