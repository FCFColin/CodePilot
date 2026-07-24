// Coordinator + Orchestrator — 多智能体任务协调器 + SubAgent Live Layer 实现。
//
// 从原单文件拆分为 3 个文件（codebase-slim-v3 Phase 6 Task 6.1）：
// - coordinator-core.ts：Coordinator 类型 + 任务分解/并行调度/结果汇总 + Layer 工厂
// - orchestrator-helpers.ts：工具过滤 + 流收集 + 子 AgentLoop 运行 + 错误转换
// - orchestrator-live.ts：ActiveTrackerLive / SubagentRegistryLive /
//   makeSubAgentOrchestratorLive / makeResearchSubagent / makeSubAgentFullLayer
//
// 本文件 re-export 全部公共符号，保持 `import { ... } from "./coordinator"` 调用方零改动。
export {
  type TaskDecompositionInput,
  type SubTask,
  type SubTaskResult,
  type CoordinationReport,
  type SubTaskExecutor,
  type CoordinatorConfig,
  type CoordinatorService,
  Coordinator,
  makeCoordinatorLive,
  makeCoordinator,
  type CoordinatorDelegate,
} from './coordinator-core';
export { filterToolRegistry } from './orchestrator-helpers';
export {
  ActiveTrackerLive,
  makeActiveTrackerLive,
  type ActiveTrackerConfig,
  SubagentRegistryLive,
  type SubAgentOrchestratorConfig,
  makeSubAgentOrchestratorLive,
  type ResearchSubagentConfig,
  makeResearchSubagent,
  makeSubAgentFullLayer,
} from './orchestrator-live';
