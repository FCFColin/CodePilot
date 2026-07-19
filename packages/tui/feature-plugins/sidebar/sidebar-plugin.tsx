// feature-plugins/sidebar/sidebar-plugin.tsx — 侧栏导航插件
// 向 "sidebar" slot 注入主导航 (Home / Sessions / Help / Exit)
// 点击/快捷键导航由 keymap 命令负责, 这里只渲染按钮

import type { JSX } from "solid-js"
import type { CodepilotTuiPlugin, CodepilotTuiSlotPlugin } from "../../src/plugin/api"

interface NavItem {
  readonly key: string
  readonly label: string
  readonly hint: string
}

const NAV_ITEMS: ReadonlyArray<NavItem> = [
  { key: "home", label: "Home", hint: "Ctrl+H" },
  { key: "sessions", label: "Sessions", hint: "Ctrl+O" },
  { key: "help", label: "Help", hint: "Leader>H" },
  { key: "exit", label: "Exit", hint: "Ctrl+Q" },
]

const sidebarSlot: CodepilotTuiSlotPlugin<"sidebar"> = {
  id: "codepilot.feature.sidebar.nav",
  slot: "sidebar",
  when: (props) => props.collapsed !== true,
  render: () => {
    return (
      <box flexDirection="column" width={20} border={true} padding={1}>
        <text fg="magenta">
          Navigate
        </text>
        {NAV_ITEMS.map((item) => (
          <box flexDirection="row">
            <text fg="white">{item.label.padEnd(12, " ")}</text>
            <text fg="gray">{item.hint}</text>
          </box>
        ))}
      </box>
    ) as unknown as JSX.Element
  },
}

export const sidebarPlugin: CodepilotTuiPlugin = {
  id: "codepilot.feature.sidebar",
  version: "1.0.0",
  name: "Sidebar Navigation",
  slots: [sidebarSlot],
}
