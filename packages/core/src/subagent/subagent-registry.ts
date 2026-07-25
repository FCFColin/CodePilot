// SubagentRegistryService — 子代理注册表（对应 Python SubagentRegistry）。
//
// 位置：原 `subagent/service.ts`（单文件塞 3 个 Service，core-internal-cleanup-v1 D6-A 拆分）
// → 独立为 `subagent/subagent-registry.ts`，与 SubAgentService / ActiveTrackerService 分离。
//
// 设计要点：
// - 对应 Python SubagentRegistry（register/get/list/names）+ get_default/set_default
// - TS 版用 Context.Tag 服务 + Ref<Map> 实现，get_default 由 Layer 装配承担
// - 管理已注册的 SubAgentProtocol 实例（如 ResearchSubagent），供主 Agent 通过名称查找并调用
import { Context, Effect } from "effect"
import type { SubAgentProtocol } from "./types"

/**
 * SubagentRegistryService — 子代理注册表。
 *
 * 对应 Python SubagentRegistry（register/get/list/names）+ get_default/set_default。
 * TS 版用 Context.Tag 服务 + Ref<Map> 实现，get_default 由 Layer 装配承担。
 *
 * 管理已注册的 SubAgentProtocol 实例（如 ResearchSubagent），
 * 供主 Agent 通过名称查找并调用。
 */
export class SubagentRegistryService extends Context.Tag("SubagentRegistryService")<
  SubagentRegistryService,
  {
    /** 注册子代理。同名覆盖。 */
    readonly register: (
      agent: SubAgentProtocol,
    ) => Effect.Effect<void>
    /** 按名称查找子代理，未找到返回 null。 */
    readonly get: (
      name: string,
    ) => Effect.Effect<SubAgentProtocol | null>
    /** 列出所有已注册子代理。 */
    readonly list: Effect.Effect<ReadonlyArray<SubAgentProtocol>>
    /** 返回所有子代理名称（排序后）。 */
    readonly names: Effect.Effect<ReadonlyArray<string>>
  }
>() {}
