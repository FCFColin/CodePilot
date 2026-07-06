/**
 * Agent 模块入口。
 *
 * 对外暴露：
 * - AgentLoopService（核心循环，Effect Stream 驱动）
 * - SessionStore（CodePilot Session V2，DP-09）
 * - 类型契约（types.ts）
 * - Pipeline 配置与辅助工具（pipeline.ts）
 *
 * 设计文档：docs/migration/adr/ADR-024-effect-ts.md（全盘 Effect-TS）
 *         docs/migration/adr/ADR-025-codepilot-protocol.md（CodePilot 协议栈）
 *         docs/migration/adr/DP-09-codepilot-session-v2.md
 */
export * from "./types"
export * from "./session"
export * from "./pipeline"
export * from "./loop"