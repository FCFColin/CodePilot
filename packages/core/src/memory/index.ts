// @codepilot/core — memory 子模块入口
// 对应 Python: codepilot/memory/__init__.py
// 全盘 Effect-TS（ADR-024）：MemoryManager → MemoryService
// 全盘 Drizzle（ADR-027）：双层存储 → memories 表
//
// T8.1-T8.5: memory 系统改进（ADR-017 改进方向）
// - T8.1: 统一 JSON 格式（exportToJson / importFromJson + MemoryJsonEntry schema）
// - T8.2: renderMarkdown 人类可读输出
// - T8.3: /memory list 命令调用 renderMarkdown
// - T8.4: Markdown → JSON 迁移函数
// - T8.5: schema 一致性验证
export * from "./types"
export * from "./service"
export * from "./layer"
export * from "./migrate"
