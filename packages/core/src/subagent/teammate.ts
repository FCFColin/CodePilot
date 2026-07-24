// ActiveTrackerService + SubagentRegistryService。
// 两个独立 Context.Tag Service（原 TeammateService 已删除 Task 1.6）。
// TaskStopRegistryService 已随 multi-agent 工具集一并删除（codebase-deep-slim-v3 Phase 5）。
import { Context, Effect } from 'effect';
import { type RunInfo, type SubAgentProtocol, SubAgentError } from './types';

/**
 * ActiveTrackerService — 追踪正在运行的子代理。
 * 对应 Python ActiveTracker，TS 版用 Ref<ReadonlyArray<RunInfo>> 替代 threading.Lock。
 * begin 返回结束回调 Effect，调用后从活跃列表中移除该子代理。
 * P0-B: begin 在活跃数 ≥ maxTotalSubAgents 时 fail SubAgentError(code='quota_exceeded')。
 */
export class ActiveTrackerService extends Context.Tag('ActiveTrackerService')<
  ActiveTrackerService,
  {
    readonly begin: (name: string) => Effect.Effect<Effect.Effect<void>, SubAgentError>;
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
