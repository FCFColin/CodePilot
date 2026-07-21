// plugin/index.ts — TUI 插件体系入口 (P1-14)
//
// 对外导出 5 个核心模块:
//   - api.tsx        类型 + createPluginRoutes + createSlotRegistry
//   - slots.tsx      createSlots + SlotHostProvider
//   - runtime.tsx    createPluginRuntime + createPluginHost + Effect 加载流程
//   - adapters.tsx   createTuiApi(createTuiApiAdapters) + attachDisposeTrigger
//   - command-shim.tsx  createCommandShim (v1 兼容)
//
// 使用示例:
//   import { createPluginHost, createTuiApi } from "@codepilot/tui/plugin"
//   const host = createPluginHost()
//   const api = createTuiApi({ ... })
//   await Effect.runPromise(host.start({ api, plugins: [homePlugin] }))

export * from './api';
export * from './slots';
export * from './runtime';
export * from './adapters';
export * from './command-shim';
