// 高级工具索引（T1.D.8 — 迁移自 Python codepilot_tools/_impl/）
//
// 9 个工具分类:
// - 自包含工具（3 个）: web_search / web_fetch / todo — 无外部 Service 依赖
// - 服务依赖工具（6 个）: mcp / skill / subagent / memory / repomap / task
//   通过 factory 函数注入 Service 实例，运行时由 Layer 装配
//
// 用法:
// ```ts
// import { AdvancedToolsLayer, makeAllAdvancedTools } from "./tools"
//
// // 注册全部 9 个工具（AdvancedToolsLayer 依赖 7 个 Service Tag）
// // 调用方需先提供: ToolRegistryService + McpClientService + SkillToolService
// //   + SubAgentService + ActiveTrackerService + MemoryService
// //   + RepoMapService + SchedulerService
// yield* Effect.provide(AdvancedToolsLayer, fullLayerWithAllServices)
//
// // 或手动构造（需提供 Service 依赖实例）
// const deps = { mcp, skill, subagent, tracker, memory, repomap, scheduler }
// const allTools = makeAllAdvancedTools(deps)
// for (const tool of allTools) yield* registry.register(tool)
// ```

import { Effect, Layer } from "effect"
import { McpClientService } from "../../mcp/client"
import { MemoryService } from "../../memory/service"
import { RepoMapService } from "../../repomap/service"
import { ActiveTrackerService, SubAgentService } from "../../subagent/service"
import { SchedulerService } from "../../scheduler/service"
import { MemoryToolDeps, makeMemoryTool } from "./memory"
import { McpToolDeps, makeMcpTool } from "./mcp"
import { RepoMapToolDeps, makeRepoMapTool } from "./repomap"
import {
  SkillToolDeps,
  SkillToolService,
  makeSkillTool,
  makeSkillToolServiceLive,
  type SkillToolServiceLiveDeps,
} from "./skill"
import { SubagentToolDeps, makeSubagentTool } from "./subagent"
import { TaskToolDeps, makeTaskTool } from "./task"
import { TodoTool } from "./todo"
import { WebFetchTool } from "./web_fetch"
import { WebSearchTool } from "./web_search"
import { ToolRegistryService } from "../service"

// ---------------------------------------------------------------------------
// 直接导出每个工具（实现 + 工厂函数）
// ---------------------------------------------------------------------------

export { WebSearchTool } from "./web_search"
export { WebFetchTool } from "./web_fetch"
export { TodoTool, clearAllTodos } from "./todo"
export { makeMcpTool, type McpToolDeps } from "./mcp"
export {
  makeSkillTool,
  type SkillToolDeps,
  SkillToolService,
  SkillToolError,
  makeSkillToolServiceLive,
  type SkillToolServiceLiveDeps,
} from "./skill"
export { makeSubagentTool, type SubagentToolDeps } from "./subagent"
export { makeMemoryTool, type MemoryToolDeps } from "./memory"
export { makeRepoMapTool, type RepoMapToolDeps } from "./repomap"
export { makeTaskTool, type TaskToolDeps } from "./task"

// ---------------------------------------------------------------------------
// 自包含工具集合（无需 Service 注入）
// ---------------------------------------------------------------------------

/**
 * 自包含高级工具集合 — 无外部 Service 依赖，可直接注册。
 *
 * 包含 3 个工具: web_search / web_fetch / todo
 */
export const allAdvancedTools = [
  WebSearchTool,
  WebFetchTool,
  TodoTool,
] as const

// ---------------------------------------------------------------------------
// 全工具工厂（注入 6 个 Service 依赖）
// ---------------------------------------------------------------------------

/**
 * 全部 6 个服务依赖工具所需的 Service 实例集合。
 *
 * 每项为对应 Service 的 `Tag.Service` 类型（即 Service 接口实现）。
 * 由 Layer 装配阶段提供，注入到工厂函数构造完整 ToolDefinition。
 */
export interface AdvancedToolDeps {
  readonly mcp: McpToolDeps["client"]
  readonly skill: SkillToolDeps["skill"]
  readonly subagent: SubagentToolDeps["subagent"]
  readonly tracker: SubagentToolDeps["tracker"]
  readonly memory: MemoryToolDeps["memory"]
  readonly repomap: RepoMapToolDeps["repomap"]
  readonly scheduler: TaskToolDeps["scheduler"]
}

/**
 * 构造全部 9 个高级工具（3 自包含 + 6 服务依赖）。
 *
 * @param deps 6 个 Service 实例（仅服务依赖工具使用）
 * @returns 9 个 ToolDefinition 数组
 */
export const makeAllAdvancedTools = (deps: AdvancedToolDeps): ReadonlyArray<import("../types").ToolDefinition> => [
  WebSearchTool,
  WebFetchTool,
  TodoTool,
  makeMcpTool({ client: deps.mcp }),
  makeSkillTool({ skill: deps.skill }),
  makeSubagentTool({ subagent: deps.subagent, tracker: deps.tracker }),
  makeMemoryTool({ memory: deps.memory }),
  makeRepoMapTool({ repomap: deps.repomap }),
  makeTaskTool({ scheduler: deps.scheduler }),
]

// ---------------------------------------------------------------------------
// Layer — 注册全部 9 个高级工具（audit-v2 #21 / S6 修复：3/9 → 9/9）
// ---------------------------------------------------------------------------

/**
 * 注册全部 9 个高级工具到 ToolRegistryService（audit-v2 #21 / S6 修复）。
 *
 * 此 Layer 依赖 7 个 Service Tag（调用方需先提供对应 Live Layer）：
 * - ToolRegistryService（注册目标）
 * - McpClientService（mcp 工具依赖）
 * - SkillToolService（skill 工具依赖；由 makeSkillToolServiceLive 适配 canonical SkillService）
 * - SubAgentService + ActiveTrackerService（subagent 工具依赖）
 * - MemoryService（memory 工具依赖）
 * - RepoMapService（repomap 工具依赖）
 * - SchedulerService（task 工具依赖）
 *
 * 用法:
 * ```ts
 * // 调用方先装配 6 个 Service Live Layer
 * const servicesLayer = Layer.mergeAll(
 *   MemoryLive({}), RepoMapLive({}), SchedulerLiveFull({}),
 *   McpClientLive({ serverConfigs: {} }), PinnedDnsLive,
 *   SkillRegistryLive, makeSkillToolServiceLive({ readFile, yamlParse }),
 *   makeSubAgentOrchestratorLive({ provider, toolRegistry }), ActiveTrackerLive,
 * )
 * // AdvancedToolsLayer 依赖 ToolRegistryService + 6 个 Service
 * const advancedLayer = Layer.provideMerge(AdvancedToolsLayer, servicesLayer)
 * const fullLayer = Layer.provideMerge(advancedLayer, ToolRegistryLive)
 * ```
 *
 * 历史背景: 原 `AdvancedToolsLayer` 仅注册 3/9 自包含工具（web_search/web_fetch/todo），
 * 6 个服务依赖工具需调用方手动 `makeAllAdvancedTools(deps)` + `registry.register()`。
 * audit-v2 #21 / S6 判定此设计为"实现-装配断层"，现修正为 9/9 全装配。
 */
export const AdvancedToolsLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* ToolRegistryService
    const mcp = yield* McpClientService
    const skill = yield* SkillToolService
    const subagent = yield* SubAgentService
    const tracker = yield* ActiveTrackerService
    const memory = yield* MemoryService
    const repomap = yield* RepoMapService
    const scheduler = yield* SchedulerService

    const deps: AdvancedToolDeps = {
      mcp,
      skill,
      subagent,
      tracker,
      memory,
      repomap,
      scheduler,
    }
    const allTools = makeAllAdvancedTools(deps)
    for (const tool of allTools) {
      yield* registry.register(tool)
    }
  }),
)
