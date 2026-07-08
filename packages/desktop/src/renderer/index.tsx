// index.tsx — SolidJS 应用入口 (挂载到 #root)
// 由 renderer.ts 动态 import 调用, 在即时 loading HTML 注入后执行。
//
// 职责: 调用 solid-js/web render() 将 <App /> 挂载到 #root 元素。
// 即时 loading 态 / 日志收集 / 错误兜底由 renderer.ts 负责 (entry 层)。

import { render } from "solid-js/web"
import { App } from "./App"
import "./app.css"

const root = document.getElementById("root")
if (root) {
  render(() => <App />, root)
}
