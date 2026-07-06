// @codepilot/tui — legacy-ui 子模块入口
// 对应 Python: codepilot/ui/ (__init__.py + 6 个 .py 文件)
// 全盘 Effect-TS (ADR-024): DisplayManager → DisplayManagerService (Context.Tag)
// 用途: Python Rich/prompt_toolkit 实现的 TS 等价类型骨架 (实际组件迁移归 Phase 4)
export * from "./types"
export * from "./panels"
export * from "./diff-view"
export * from "./banner"
export * from "./live-panel"
export * from "./slash"
export * from "./display"
