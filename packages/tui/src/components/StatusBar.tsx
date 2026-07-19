// components/StatusBar.tsx - 状态栏
// 设计: 显示 agent / model / 路由 / token 用量 / 安全状态

import { createMemo, Show } from "solid-js"
import { useRoute, useLocal, useTheme, useOpencodeKeymap, useGoal } from "./context"

export function StatusBar() {
  const route = useRoute()
  const local = useLocal()
  const theme = useTheme()
  const keymap = useOpencodeKeymap()
  const goal = useGoal()

  const routeLabel = createMemo(() => {
    const r = route.data()
    if (r.type === "home") return "home"
    if (r.type === "session") return `session:${r.sessionID.slice(0, 8)}`
    if (r.type === "plugin") return `plugin:${r.id}`
    if (r.type === "settings") return "settings"
    if (r.type === "sessions") return "sessions"
    if (r.type === "help") return "help"
    return "unknown"
  })

  const modelLabel = createMemo(() => {
    const m = local.model()
    if (!m) return "no-model"
    return `${m.providerID}/${m.modelID}`
  })

  // 命令总数 (palette + input)
  const commandCount = createMemo(() => keymap.keymap.commands().length)

  // P3-2.2: goal 描述截断到 30 字符 (避免撑爆状态栏)
  const goalLabel = createMemo(() => {
    const desc = goal.description()
    return desc.length > 30 ? `${desc.slice(0, 30)}…` : desc
  })

  return (
    <box flexShrink={0} flexDirection="row" backgroundColor="blue">
      <text padding={1}> {local.agent()} </text>
      <text padding={1}> | {modelLabel()} </text>
      <text padding={1}> | {routeLabel()} </text>
      <Show when={theme.locked()} fallback={<text padding={1}> | {theme.mode()} </text>}>
        <text padding={1}> | 🔒 {theme.mode()} </text>
      </Show>
      <Show when={goal.active()}>
        <text padding={1} fg="yellow"> | 🎯 {goalLabel()} </text>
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
