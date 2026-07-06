// SubAgent 模块入口。
//
// 对外暴露：
// - SubAgentService（编排核心，spawn / spawnParallel）
// - ActiveTrackerService（运行中子代理追踪）
// - SubagentRegistryService（子代理注册表）
// - 类型契约（types.ts）
// - Live Layer 构造器 + ResearchSubagent 工厂（orchestrator.ts）
//
// 设计文档：docs/adr/024-server-architecture.md（全盘 Effect-TS）
export * from "./types"
export * from "./service"
export * from "./orchestrator"
