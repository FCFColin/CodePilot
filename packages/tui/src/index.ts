// @codepilot/tui entry point
// ADR-023: FFI+Zig 全量路径 + T0.6 降级策略 (ffi/bun-native/fallback)
// Phase 4: TUI 组件层 (SolidJS + OpenTUI Renderable)
export * from './renderer-detector';
export * from './test-renderable';
export * from './ui-data';

export * from './renderers/fallback';

// Phase 4 新增: TUI 组件层
export * from './store';
export * from './keymap';
export * from './render';
export * from './components';

// P1-14: TUI 插件体系 (adapters/api/runtime/slots/command-shim)
export * from './plugin';
