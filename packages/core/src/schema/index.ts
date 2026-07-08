// @codepilot/core — schema 模块入口 (T3.5 #86)
//
// 集中导出各模块 Effect Schema 定义，对齐 OpenCode 上游 packages/schema/src/ 模式。
// 各模块 Schema 与对应 types.ts (readonly interface) 并存:
// - types.ts: 提供 readonly interface (Snapshot, 零运行时开销)
// - schema/*.ts: 提供 Schema.Class (带运行时解码器, 供 IPC / 持久化 / 跨进程使用)
//
// 渐进补齐策略 (T3.5 #86, 37 → 99 目标):
//   Phase 1 (本次): 核心模块 16 个 schema 文件 (agent/session/provider/tool/cost/memory/
//                   git/subagent/security/scheduler/repomap/lsp/browser/hook/telemetry/mcp/commands)
//   Phase 2 (后续): instruction/context/models 等模块 Schema 收拢
//   Phase 3 (后续): 跨包共享 (packages/schema/src/ 承载)
export * from "./agent"
export * from "./session"
export * from "./provider"
export * from "./tool"
export * from "./cost"
export * from "./memory"
export * from "./git"
export * from "./subagent"
export * from "./security"
export * from "./scheduler"
export * from "./repomap"
export * from "./lsp"
export * from "./browser"
export * from "./hook"
export * from "./telemetry"
export * from "./mcp"
export * from "./commands"
