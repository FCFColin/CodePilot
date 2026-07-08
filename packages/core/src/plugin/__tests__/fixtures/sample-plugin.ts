// 测试用 fixture 插件模块（供 loadModule dynamic import 测试）
// 导出一个符合 PluginModule 接口的对象
import { Effect } from "effect"
import type { PluginModule } from "../../types"

const samplePlugin: PluginModule = {
  setup: () => Effect.succeed(undefined),
  teardown: () => Effect.succeed(undefined),
  pre_tool_use: () => Effect.succeed({ from: "sample-plugin" }),
}

export default samplePlugin
export { samplePlugin }
