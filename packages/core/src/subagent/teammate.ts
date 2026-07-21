// ActiveTrackerService + SubagentRegistryService + TaskStopRegistryService。
// 三个独立 Context.Tag Service（原 TeammateService 已删除 Task 1.6）。
import { Context, Effect, Fiber, Layer, Ref } from 'effect';
import { SubAgentError, type RunInfo, type SubAgentProtocol } from './types';

/**
 * ActiveTrackerService — 追踪正在运行的子代理。
 * 对应 Python ActiveTracker，TS 版用 Ref<ReadonlyArray<RunInfo>> 替代 threading.Lock。
 * begin 返回结束回调 Effect，调用后从活跃列表中移除该子代理。
 */
export class ActiveTrackerService extends Context.Tag('ActiveTrackerService')<
  ActiveTrackerService,
  {
    readonly begin: (name: string) => Effect.Effect<Effect.Effect<void>>;
    readonly active: Effect.Effect<ReadonlyArray<RunInfo>>;
    readonly activeCount: Effect.Effect<number>;
    readonly activeNames: Effect.Effect<ReadonlyArray<string>>;
  }
>() {}

/**
 * SubagentRegistryService — 子代理注册表。
 * 对应 Python SubagentRegistry（register/get/list/names）+ get_default。
 * 管理已注册的 SubAgentProtocol 实例（如 ResearchSubagent），供主 Agent 按名称查找调用。
 */
export class SubagentRegistryService extends Context.Tag('SubagentRegistryService')<
  SubagentRegistryService,
  {
    readonly register: (agent: SubAgentProtocol) => Effect.Effect<void>;
    readonly get: (name: string) => Effect.Effect<SubAgentProtocol | null>;
    readonly list: Effect.Effect<ReadonlyArray<SubAgentProtocol>>;
    readonly names: Effect.Effect<ReadonlyArray<string>>;
  }
>() {}

/** Agent 停止状态。 */
export type AgentStopStatus = 'running' | 'stopped' | 'not-running';

/** TaskStopRegistry 内部条目（不导出）。 */
interface RegistryEntry {
  readonly fiber?: Fiber.RuntimeFiber<unknown, unknown>;
  readonly stoppedAt?: number;
  readonly registeredAt: number;
}

/** stopAgent 操作的结果。 */
export interface StopAgentResult {
  readonly teamId: string;
  readonly agentId: string;
  readonly status: 'stopped' | 'already-stopped' | 'not-running';
  readonly interrupted: boolean;
}

function makeKey(teamId: string, agentId: string): string {
  return `${teamId}::${agentId}`;
}

/**
 * TaskStopRegistryService — 运行中 agent 的停止注册表。
 * 提供 agent 运行状态追踪 + Fiber 中断能力，供 task_stop 工具使用。
 * 与 ActiveTrackerService 的关系：
 * - ActiveTrackerService 追踪 spawn 出的 subagent（subagent-XXXX）
 * - 本服务追踪 team 中的 agentId（用户提供的标识），两者独立
 */
export class TaskStopRegistryService extends Context.Tag('TaskStopRegistryService')<
  TaskStopRegistryService,
  {
    /** 标记 agent 为运行中（不持有 Fiber，仅状态）。已存在条目时覆盖。 */
    readonly markRunning: (teamId: string, agentId: string) => Effect.Effect<void, SubAgentError>;
    /** 注册 Fiber 句柄（用于真实中断）。条目已存在时更新 fiber 字段。 */
    readonly registerFiber: (
      teamId: string,
      agentId: string,
      fiber: Fiber.RuntimeFiber<unknown, unknown>,
    ) => Effect.Effect<void, SubAgentError>;
    /** 停止 agent：running→stopped / stopped→already-stopped / 不存在→not-running。 */
    readonly interrupt: (
      teamId: string,
      agentId: string,
    ) => Effect.Effect<StopAgentResult, SubAgentError>;
    readonly getStatus: (
      teamId: string,
      agentId: string,
    ) => Effect.Effect<AgentStopStatus, SubAgentError>;
    /** 注销 agent（用于 agent 完成后的清理，不调用 Fiber.interrupt）。 */
    readonly unregister: (teamId: string, agentId: string) => Effect.Effect<void, SubAgentError>;
    /** 调试用：返回所有条目快照。 */
    readonly snapshot: Effect.Effect<
      ReadonlyArray<{
        readonly teamId: string;
        readonly agentId: string;
        readonly status: AgentStopStatus;
        readonly hasFiber: boolean;
      }>
    >;
  }
>() {}

/**
 * TaskStopRegistryService 默认 Live 实现。
 * 状态：Ref<Map<compositeKey, RegistryEntry>>。
 */
export const TaskStopRegistryLive: Layer.Layer<TaskStopRegistryService, never, never> =
  Layer.effect(
    TaskStopRegistryService,
    Effect.gen(function* () {
      const ref = yield* Ref.make<Map<string, RegistryEntry>>(new Map());

      const markRunning = (teamId: string, agentId: string): Effect.Effect<void, SubAgentError> =>
        Ref.update(ref, (map) => {
          const key = makeKey(teamId, agentId);
          const existing = map.get(key);
          const entry: RegistryEntry = {
            fiber: existing?.fiber,
            stoppedAt: existing?.stoppedAt,
            registeredAt: existing?.registeredAt ?? Date.now(),
          };
          const next = new Map(map);
          next.set(key, entry);
          return next;
        });

      const registerFiber = (
        teamId: string,
        agentId: string,
        fiber: Fiber.RuntimeFiber<unknown, unknown>,
      ): Effect.Effect<void, SubAgentError> =>
        Ref.update(ref, (map) => {
          const key = makeKey(teamId, agentId);
          const existing = map.get(key);
          const entry: RegistryEntry = {
            fiber,
            stoppedAt: existing?.stoppedAt,
            registeredAt: existing?.registeredAt ?? Date.now(),
          };
          const next = new Map(map);
          next.set(key, entry);
          return next;
        });

      const interrupt = (
        teamId: string,
        agentId: string,
      ): Effect.Effect<StopAgentResult, SubAgentError> =>
        Effect.gen(function* () {
          const key = makeKey(teamId, agentId);
          const map = yield* Ref.get(ref);
          const entry = map.get(key);

          if (entry === undefined) {
            return { teamId, agentId, status: 'not-running', interrupted: false };
          }
          if (entry.stoppedAt !== undefined) {
            return { teamId, agentId, status: 'already-stopped', interrupted: false };
          }

          let interrupted = false;
          if (entry.fiber !== undefined) {
            yield* Fiber.interrupt(entry.fiber).pipe(Effect.catchAllCause(() => Effect.void));
            interrupted = true;
          }

          yield* Ref.update(ref, (m) => {
            const next = new Map(m);
            next.set(key, { ...entry, stoppedAt: Date.now() });
            return next;
          });

          return { teamId, agentId, status: 'stopped', interrupted };
        });

      const getStatus = (
        teamId: string,
        agentId: string,
      ): Effect.Effect<AgentStopStatus, SubAgentError> =>
        Effect.gen(function* () {
          const map = yield* Ref.get(ref);
          const entry = map.get(makeKey(teamId, agentId));
          if (entry === undefined) return 'not-running';
          if (entry.stoppedAt !== undefined) return 'stopped';
          return 'running';
        });

      const unregister = (teamId: string, agentId: string): Effect.Effect<void, SubAgentError> =>
        Ref.update(ref, (map) => {
          const key = makeKey(teamId, agentId);
          if (!map.has(key)) return map;
          const next = new Map(map);
          next.delete(key);
          return next;
        });

      const snapshot = Effect.gen(function* () {
        const map = yield* Ref.get(ref);
        return Array.from(map.entries()).map(([key, entry]) => {
          const [teamId, agentId] = key.split('::');
          const status: AgentStopStatus = entry.stoppedAt !== undefined ? 'stopped' : 'running';
          return { teamId, agentId, status, hasFiber: entry.fiber !== undefined };
        });
      });

      return TaskStopRegistryService.of({
        markRunning,
        registerFiber,
        interrupt,
        getStatus,
        unregister,
        snapshot,
      });
    }),
  );
