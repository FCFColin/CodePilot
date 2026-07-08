/**
 * Session 子模块入口。
 *
 * 对应 Python: codepilot/session/__init__.py
 *
 * 设计说明:
 * - agent/session.ts 已实现 Session V2 (SessionStore, DP-09)
 * - 本模块补充:
 *   1. CheckpointService — 基于 Git stash/commit 的检查点管理 (红色无等价物)
 *   2. SessionExportService — Markdown / JSON 导出 (V1 SessionRecord 格式)
 *   3. 脱敏辅助 + 自动日志归档 (~/.codepilot/logs/)
 *   4. V2 → V1 转换工具 (集成 SessionStore, 不重复实现)
 *
 * 不重复 agent/session.ts 的 V2 类型 (SessionId / SessionMessage / SessionInfo / SessionStore)
 *
 * 全盘 Effect-TS (ADR-024): Context.Tag + Layer.effect + Schema.TaggedErrorClass
 */
export * from "./types"
export * from "./checkpoint"
export * from "./manager"
export * from "./v2-runtime"
