/**
 * AgentV2 — 轻量级 Agent 注册表（Task 3: 重建 AgentRegistry 轻量版）。
 *
 * 设计来源：opencode agent.ts（111 行），省略 State.Transformable / location node 等复杂逻辑。
 *
 * 职责：
 * - 维护 Agent 定义注册表（Ref<Map<string, AgentDefinition>>，Fiber 安全）
 * - 提供 list / get / select / resolve / register 操作
 * - Live Layer 预注册 3 个内置 agent: build / plan / review
 *
 * 与 subagent/types.ts 的团队成员 AgentDefinition 区别：
 * - 本文件 AgentDefinition 是注册表条目（mode/steps/permissions/model）
 * - subagent AgentDefinition 是团队协作成员（systemPrompt/teamRole/capabilities）
 */
import { Context, Effect, Layer, Ref } from 'effect';
import { Schema } from 'effect';

// ============================================================================
// AgentMode + AgentDefinition
// ============================================================================

/** Agent 运行模式。 */
export type AgentMode = 'subagent' | 'primary' | 'all';

/** Agent 注册表条目定义。 */
export interface AgentDefinition {
  /** 唯一标识，如 "build" / "plan"。 */
  readonly id: string;
  /** 显示名。 */
  readonly name?: string;
  /** 何时使用此 Agent 的描述。 */
  readonly description?: string;
  /** 系统提示。 */
  readonly prompt?: string;
  /** 运行模式，默认 "all"。 */
  readonly mode?: AgentMode;
  /** 是否对用户隐藏，默认 false。 */
  readonly hidden?: boolean;
  /** 最大步数上限。 */
  readonly steps?: number;
  /** 工具白名单（undefined = 全部工具）。 */
  readonly permissions?: ReadonlyArray<string>;
  /** 关联模型。 */
  readonly model?: string;
}

// ============================================================================
// 错误（Schema.TaggedError）
// ============================================================================

export class AgentNotFoundError extends Schema.TaggedError<AgentNotFoundError>()(
  'AgentNotFoundError',
  { id: Schema.String },
) {}

export class DuplicateAgentError extends Schema.TaggedError<DuplicateAgentError>()(
  'DuplicateAgentError',
  { id: Schema.String },
) {}

// ============================================================================
// AgentV2 Service（Context.Tag 模式）
// ============================================================================

/** AgentV2 服务接口。 */
export interface AgentV2Interface {
  /** 默认 agent id（"build"）。 */
  readonly defaultID: string;
  /** 列出全部已注册 agent。 */
  readonly list: () => Effect.Effect<ReadonlyArray<AgentDefinition>>;
  /** 按 id 查找，未找到返回 undefined。 */
  readonly get: (id: string) => Effect.Effect<AgentDefinition | undefined>;
  /** 选择 agent：无 id 或 id 不存在时回退到 default（永不抛错）。 */
  readonly select: (id?: string) => Effect.Effect<AgentDefinition>;
  /** 精确解析：未找到抛 AgentNotFoundError。 */
  readonly resolve: (id: string) => Effect.Effect<AgentDefinition, AgentNotFoundError>;
  /** 注册新 agent，id 重复抛 DuplicateAgentError。 */
  readonly register: (def: AgentDefinition) => Effect.Effect<void, DuplicateAgentError>;
}

/** AgentV2 — 轻量级 Agent 注册表 Service（Context.Tag 模式）。 */
export class AgentV2 extends Context.Tag('AgentV2')<AgentV2, AgentV2Interface>() {}

// ============================================================================
// 内置 Agent
// ============================================================================

/** 默认 agent id。 */
export const DEFAULT_AGENT_ID = 'build';

const BUILTIN_AGENTS: ReadonlyArray<AgentDefinition> = [
  {
    id: 'build',
    name: 'Build',
    description: '通用编码 agent，负责实现功能、修复缺陷、重构代码',
    mode: 'primary',
    steps: 50,
  },
  {
    id: 'plan',
    name: 'Plan',
    description: '规划 agent，负责分解任务、设计方案、输出实施计划',
    mode: 'primary',
    steps: 20,
  },
  {
    id: 'review',
    name: 'Review',
    description: '审查 agent，作为子代理对代码 / 方案进行评审',
    mode: 'subagent',
    steps: 30,
  },
];

// ============================================================================
// Live Layer
// ============================================================================

/**
 * AgentV2Live — 预注册 3 个内置 agent (build/plan/review)。
 *
 * 内部状态：Ref<Map<string, AgentDefinition>>（Fiber 安全的原子引用）。
 * select 语义：id 命中则返回；否则回退 default("build")，再回退第一个可选 agent。
 */
export const AgentV2Live = Layer.effect(
  AgentV2,
  Effect.gen(function* () {
    const agentsRef = yield* Ref.make<Map<string, AgentDefinition>>(
      new Map(BUILTIN_AGENTS.map((a) => [a.id, a])),
    );

    const selectable = (def: AgentDefinition | undefined): def is AgentDefinition =>
      def !== undefined && def.mode !== 'subagent' && !def.hidden;

    const list = (): Effect.Effect<ReadonlyArray<AgentDefinition>> =>
      Effect.gen(function* () {
        const map = yield* Ref.get(agentsRef);
        return Array.from(map.values());
      });

    const get = (id: string): Effect.Effect<AgentDefinition | undefined> =>
      Effect.gen(function* () {
        const map = yield* Ref.get(agentsRef);
        return map.get(id);
      });

    const resolve = (id: string): Effect.Effect<AgentDefinition, AgentNotFoundError> =>
      Effect.gen(function* () {
        const map = yield* Ref.get(agentsRef);
        const def = map.get(id);
        if (def === undefined) {
          yield* Effect.fail(new AgentNotFoundError({ id }));
        }
        return def as AgentDefinition;
      });

    const select = (id?: string): Effect.Effect<AgentDefinition> =>
      Effect.gen(function* () {
        const map = yield* Ref.get(agentsRef);
        if (id !== undefined) {
          const hit = map.get(id);
          if (hit !== undefined) return hit;
        }
        // 回退到 default ("build")
        const build = map.get(DEFAULT_AGENT_ID);
        if (selectable(build)) return build as AgentDefinition;
        // 再回退到第一个可选 agent
        for (const def of map.values()) {
          if (selectable(def)) return def;
        }
        // 极端回退：注册表为空或全部不可选
        return { id: DEFAULT_AGENT_ID, mode: 'primary' };
      });

    const register = (
      def: AgentDefinition,
    ): Effect.Effect<void, DuplicateAgentError> =>
      Effect.gen(function* () {
        const map = yield* Ref.get(agentsRef);
        if (map.has(def.id)) {
          yield* Effect.fail(new DuplicateAgentError({ id: def.id }));
        }
        const next = new Map(map);
        next.set(def.id, def);
        yield* Ref.set(agentsRef, next);
      });

    return AgentV2.of({
      defaultID: DEFAULT_AGENT_ID,
      list,
      get,
      select,
      resolve,
      register,
    });
  }),
);