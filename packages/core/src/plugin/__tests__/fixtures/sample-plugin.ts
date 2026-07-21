// P1-26: 最小可加载的插件 fixture，供 registry.test.ts 的 loadModule (dynamic import) 测试使用。
//
// 导出 PluginModule（default + 命名导出，registry.ts 两种导出形式均支持）。
// 仅实现 pre_tool_use hook，用于验证 dynamic import + 缓存语义。

import { Effect } from 'effect';
import type { PluginModule } from '../../types';

const samplePlugin: PluginModule = {
  setup: () => Effect.succeed(undefined),
  teardown: () => Effect.succeed(undefined),
  pre_tool_use: (_ctx) => Effect.succeed({ ok: true }),
};

export default samplePlugin;
export { samplePlugin };
