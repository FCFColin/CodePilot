// components/HeaderBar.tsx - 顶部标题栏
// 设计: 显示应用名称 / 版本 / 当前工作区 / agent, 简洁单行布局

import { createMemo } from "solid-js"
import { useTuiPaths, useLocal, useRoute } from "./context"

export interface HeaderBarProps {
  readonly appName?: string
  readonly version?: string
}

// 标题栏最大宽度 (字符), 超出截断
export const HEADER_MAX_WIDTH = 80

export function HeaderBar(props: HeaderBarProps = {}) {
  const paths = useTuiPaths()
  const local = useLocal()
  const route = useRoute()

  const appName = () => props.appName ?? "CodePilot"
  const version = () => props.version ?? "0.1.0"

  const workspaceLabel = createMemo(() => {
    const cwd = paths.cwd
    const seg = cwd.split(/[\\/]/).filter(Boolean)
    return seg.length ? seg[seg.length - 1] : cwd
  })

  const routeTag = createMemo(() => {
    const r = route.data()
    if (r.type === "home") return ""
    if (r.type === "session") return ` #${r.sessionID.slice(0, 6)}`
    if (r.type === "plugin") return ` ${r.id}`
    if (r.type === "settings") return " Settings"
    if (r.type === "sessions") return " Sessions"
    if (r.type === "help") return " Help"
    return ""
  })

  return (
    <box flexShrink={0} flexDirection="row" backgroundColor="black">
      <text padding={1}> {appName()} v{version()} </text>
      <text padding={1}> | {workspaceLabel()}{routeTag()} </text>
      <text padding={1}> | agent: {local.agent()} </text>
    </box>
  )
}

/** HeaderBar controller (用于测试, 不渲染 JSX) */
export function createHeaderBarController() {
  return {
    formatWorkspace: (cwd: string) => {
      const seg = cwd.split(/[\\/]/).filter(Boolean)
      return seg.length ? (seg[seg.length - 1] as string) : cwd
    },
    formatRouteTag: (route: { type: string; sessionID?: string; id?: string }) => {
      if (route.type === "home") return ""
      if (route.type === "session") return ` #${(route.sessionID ?? "").slice(0, 6)}`
      return ` ${route.id ?? ""}`
    },
    truncate: (text: string, max = HEADER_MAX_WIDTH) =>
      text.length > max ? `${text.slice(0, max - 3)}...` : text,
  }
}

export type HeaderBarController = ReturnType<typeof createHeaderBarController>
