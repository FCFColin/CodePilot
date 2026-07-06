// components/StatusBar.tsx - 状态栏
// 对应 OpenCode packages/tui/src/routes/session.tsx 底部状态栏
// 设计: 显示 agent / model / 路由 / token 用量 / 安全状态

import { createMemo, Show } from "solid-js"
import { useRoute, useLocal, useTheme, useOpencodeKeymap } from "./context"

export function StatusBar() {
  const route = useRoute()
  const local = useLocal()
  const theme = useTheme()
  const keymap = useOpencodeKeymap()

  const routeLabel = createMemo(() => {
    const r = route.data()
    if (r.type === "home") return "home"
    if (r.type === "session") return `session:${r.sessionID.slice(0, 8)}`
    return `plugin:${r.id}`
  })

  const modelLabel = createMemo(() => {
    const m = local.model()
    if (!m) return "no-model"
    return `${m.providerID}/${m.modelID}`
  })

  // 命令总数 (palette + input)
  const commandCount = createMemo(() => keymap.keymap.commands().length)

  return (
    <box flexShrink={0} flexDirection="row" backgroundColor="blue" color="white">
      <text padding={1}> {local.agent()} </text>
      <text padding={1}> | {modelLabel()} </text>
      <text padding={1}> | {routeLabel()} </text>
      <Show when={theme.locked()}>
        <text padding={1}> | 🔒 {theme.mode()} </text>
      </Show>
      <Show when={!theme.locked()}>
        <text padding={1}> | {theme.mode()} </text>
      </Show>
      <text padding={1}> | cmds: {commandCount()} </text>
    </box>
  )
}

/** 状态栏 controller (用于测试) */
export function createStatusBarController() {
  return {
    formatRoute: (route: { type: string; sessionID?: string; id?: string }) => {
      if (route.type === "home") return "home"
      if (route.type === "session") return `session:${(route.sessionID ?? "").slice(0, 8)}`
      if (route.type === "plugin") return `plugin:${route.id ?? ""}`
      return "unknown"
    },
    formatModel: (model?: { providerID: string; modelID: string }) =>
      model ? `${model.providerID}/${model.modelID}` : "no-model",
  }
}

export type StatusBarController = ReturnType<typeof createStatusBarController>
