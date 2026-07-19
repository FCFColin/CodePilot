// 多智能体工具集合（Task 26）— 团队生命周期 + 消息传递 + 任务查询/停止。
//
// 5 个工具均使用 V2 Tool.make 工厂创建（opaque ToolV2），通过 LocationRegistry 注册：
// - team_create: 创建团队（Task 26.1）— 见 ./team
// - team_delete: 删除团队（幂等，Task 26.2）— 见 ./team
// - send_message: agent 间消息传递（点对点/广播，Task 26.3）— 见 ./send-message
// - task_output: 查询 agent 输出（Task 26.4）— 见 ./task
// - task_stop: 停止 agent/team（Task 26.5）— 见 ./task
//
// 文件结构（P3-2 收敛：原 5 个工具文件 → 3 个，按职责分组）：
// - team.ts:        team_create + team_delete（团队生命周期）
// - task.ts:        task_output + task_stop（任务运行时：查询 + 停止）
// - send-message.ts: send_message（消息传递，职责单一保持独立）
//
// 集成方式：
// - MultiAgentToolsLayer 依赖 LocationRegistry（V2 工具注册表）
// - 调用方通过 Layer.provideMerge 装配 LocationRegistryLive + MultiAgentToolsLayer
// - execute 运行时依赖 SubAgentService（由调用方 Layer 装配保证）
import { Effect, Layer } from "effect"
import { LocationRegistry, PROCESS_LOCATION } from "../registry/location-registry"
import { teamCreateTool, teamDeleteTool } from "./team"
import { sendMessageTool } from "./send-message"
import { taskOutputTool, taskStopTool } from "./task"

// ---------------------------------------------------------------------------
// 工具 re-export
// ---------------------------------------------------------------------------

export { teamCreateTool, teamDeleteTool } from "./team"
export { sendMessageTool } from "./send-message"
export { taskOutputTool, taskStopTool } from "./task"

// ---------------------------------------------------------------------------
// 工具集合
// ---------------------------------------------------------------------------

/**
 * 全部 5 个多智能体工具集合。
 *
 * 用于批量注册到 LocationRegistry。
 */
export const allMultiAgentTools = [
  teamCreateTool,
  teamDeleteTool,
  sendMessageTool,
  taskOutputTool,
  taskStopTool,
] as const

// ---------------------------------------------------------------------------
// MultiAgentToolsLayer — 注册 5 个 V2 工具到 LocationRegistry
// ---------------------------------------------------------------------------

/**
 * 注册全部 5 个多智能体工具到 LocationRegistry（process Location）。
 *
 * 依赖：
 * - LocationRegistry（V2 工具注册表）
 *
 * 运行时依赖（execute 执行时由调用方 Layer 装配保证）：
 * - SubAgentService（5 个工具的 execute 均通过 yield* SubAgentService 解析）
 *
 * 用法：
 * ```ts
 * const layer = Layer.provideMerge(
 *   MultiAgentToolsLayer,
 *   Layer.mergeAll(LocationRegistryLive, makeSubAgentOrchestratorLive({ provider, toolRegistry })),
 * )
 * ```
 *
 * 注意：与 BuiltinToolsLayer/AdvancedToolsLayer（注册 legacy ToolDefinition 到
 * ToolRegistryService）不同，本 Layer 注册 V2 ToolV2 到 LocationRegistry。
 * V2 工具通过 Tool.settle 执行，不经过 legacy ToolExecutor。
 */
export const MultiAgentToolsLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* LocationRegistry
    for (const tool of allMultiAgentTools) {
      yield* registry.register(PROCESS_LOCATION, tool)
    }
  }),
)
