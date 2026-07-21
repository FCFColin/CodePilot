// feature-plugins/index.ts — CodePilot 内置 feature 插件聚合入口
// 由 tui.ts (CLI 主入口) 在创建 App 时传入 AppProps.pluginRuntime 之前加载
//
// 使用示例:
//   import { createPluginHost, createTuiApi } from "../src/plugin"
//   import { builtinPlugins } from "../feature-plugins"
//   const host = createPluginHost()
//   await Effect.runPromise(host.start({ api, plugins: builtinPlugins }))
//   <App pluginRuntime={host.runtime} />

export { homePlugin } from './home';
export { sidebarPlugin } from './sidebar';
export { systemPlugin } from './system';

import { homePlugin } from './home';
import { sidebarPlugin } from './sidebar';
import { systemPlugin } from './system';

/** 所有内置 feature 插件 (顺序即加载顺序) */
export const builtinPlugins: ReadonlyArray<
  typeof homePlugin | typeof sidebarPlugin | typeof systemPlugin
> = [homePlugin, sidebarPlugin, systemPlugin];
