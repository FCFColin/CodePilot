// @codepilot/schema — 独立 Schema 包 (P1-10 / Task 38)
//
// 最小版本: 9 个核心 schema 模块, 用于跨包共享 Effect Schema 定义
// 供 IPC 传输 / 持久化 / 跨进程序列化使用
//
// 与 packages/core/src/schema/ 互补: 该目录已存在 16 个 schema 文件,
// 后续 Task 将逐步迁移到本独立包; 本 Task 仅创建最小版本骨架
export * from "./session"
export * from "./event"
export * from "./permission"
export * from "./provider"
export * from "./model"
export * from "./llm"
export * from "./agent"
export * from "./command"
export * from "./plugin"
