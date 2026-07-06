// @codepilot/core — legacy-db 子模块入口
// 对应 Python: codepilot/db/ (manager.py + repositories/*.py)
// 全盘 Effect-TS (ADR-024) + Drizzle (ADR-027)
// 用途: 旧 SQLite schema (4 表) 兼容层, 为 Phase 5 数据迁移前置
export * from "./types"
export * from "./schema"
export * from "./compat"
export * from "./migrator"
