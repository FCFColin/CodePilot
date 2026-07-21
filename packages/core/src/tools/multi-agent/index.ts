// 多智能体工具集合（5 个 V2 ToolV2，通过 LocationRegistry 注册）。
// - team_create / team_delete: 团队生命周期（./team）
// - send_message: agent 间消息传递（./send-message）
// - task_output / task_stop: 任务运行时查询 + 停止（./task）
// 运行时 execute 依赖 SubAgentService（由调用方 Layer 装配保证）。
import { Effect, Layer } from 'effect';
import { LocationRegistry, PROCESS_LOCATION } from '../registry/location-registry';
import { teamCreateTool, teamDeleteTool } from './team';
import { sendMessageTool } from './send-message';
import { taskOutputTool, taskStopTool } from './task';

export { teamCreateTool, teamDeleteTool } from './team';
export { sendMessageTool } from './send-message';
export { taskOutputTool, taskStopTool } from './task';

/** 全部 5 个多智能体工具集合（用于批量注册到 LocationRegistry）。 */
export const allMultiAgentTools = [
  teamCreateTool,
  teamDeleteTool,
  sendMessageTool,
  taskOutputTool,
  taskStopTool,
] as const;

/**
 * 注册全部 5 个多智能体工具到 LocationRegistry（process location）。
 * 依赖：LocationRegistry（构建时）；SubAgentService（运行时，由调用方 Layer 装配）。
 */
export const MultiAgentToolsLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* LocationRegistry;
    for (const tool of allMultiAgentTools) {
      yield* registry.register(PROCESS_LOCATION, tool);
    }
  }),
);
