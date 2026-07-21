// SubAgent 模块入口。
//
// 对外暴露：
// - SubAgentService（编排核心，spawn / spawnParallel / coordinate）
// - ActiveTrackerService（运行中子代理追踪）
// - SubagentRegistryService（子代理注册表）
// - TaskStopRegistryService（P3-8：task_stop 停止注册表，按 teamId+agentId 追踪运行中 agent）
// - Coordinator（Task 23：任务分解 + 并行调度 + 结果汇总）
// - 类型契约（types.ts）
// - Live Layer 构造器 + ResearchSubagent 工厂
//
// 文件结构（codebase-deep-slim-v2 Task 3.2 合并后 4 个文件）：
// - types.ts：类型契约
// - service.ts：SubAgentService + Team/AgentMessage/CoordinateResult 类型
// - coordinator.ts：Coordinator + Orchestrator（含 ActiveTrackerLive/SubagentRegistryLive/
//   makeSubAgentOrchestratorLive/makeResearchSubagent/makeSubAgentFullLayer/filterToolRegistry）
// - teammate.ts：ActiveTrackerService + SubagentRegistryService +
//   TaskStopRegistryService（三个独立 Service，原 TeammateService 已删除 Task 1.6）
//
// 设计文档：docs/adr/024-server-architecture.md（全盘 Effect-TS）
export * from './types';
export * from './service';
export * from './coordinator';
export * from './teammate';
