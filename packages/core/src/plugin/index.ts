// @codepilot/core — Plugin 模块入口
// 对应 Python: src/codepilot/plugin/__init__.py
//
// 模块结构:
// - types.ts      — PluginManifest / PluginCapabilities / PluginModule / PluginError 等
// - manifest.ts   — Effect Schema 定义（PluginManifestSchema / PluginCapabilitiesSchema）
// - service.ts    — PluginRegistryService / PluginHostService / PluginService (Context.Tag)
// - registry.ts   — PluginRegistryLive / PluginHostLive / PluginServiceLive (Layer)
//
// ADR-024 (全盘 Effect-TS): 所有 plugin I/O 通过 Effect 表达。
// OpenCode v2 Plugin { id, effect } 接口通过 PluginRuntime 类型对接。

export * from "./types"
export * from "./manifest"
export * from "./service"
export * from "./registry"
