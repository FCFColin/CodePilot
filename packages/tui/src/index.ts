// @codepilot/tui entry point
// ADR-023: FFI+Zig 全量路径, ADR-024: 全盘 Effect-TS
// Phase 4: TUI 组件层 (SolidJS + OpenTUI Renderable)
export * from "./renderer-detector"
export * from "./test-renderable"
export * from "./legacy-ui"

// Phase 4 新增: TUI 组件层
export * from "./store"
export * from "./keymap"
export * from "./render"
export * from "./components"