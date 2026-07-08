// @codepilot/core — migration 子模块入口
// 对应 ADR-027: 全盘 Drizzle (CodePilot 19 表 + 事件溯源) 数据迁移工具
// 用途: Phase 5 数据迁移与兼容 (JSON/SQLite 旧 schema → Drizzle 新 schema)
//
// 子模块:
// - types: 迁移类型定义 (MigrationConfig / DataMigrationResult / MigrationStats)
// - tool: DataMigrationService Effect Service (migrate + verify)
// - semantic-loss: 6 处语义损失点处理 (audit_logs → event / 时间戳 / Windows 路径)
// - schema-sync: CodePilot 37 migration 文件同步 + Effect.die 中断处理
// - config-migrator: .codepilot → .local/share/codepilot + CODEPILOT_ → CODEPILOT_
export * from "./types"
export * from "./semantic-loss"
export * from "./schema-sync"
export * from "./config-migrator"
export * from "./tool"
export * from "./legacy-types"
export * from "./legacy-schema"
export * from "./legacy-compat"
export * from "./legacy-migrator"
