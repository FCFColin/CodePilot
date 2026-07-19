// pages/layout.tsx — 应用布局骨架 (P1-4)
//
// 职责:
//   - 三段式语义结构: <nav> 侧边栏 + <main> 主内容区 + <footer> 状态栏
//   - 侧边栏: 会话快速入口 + 主题切换 (通过 @codepilot/ui/context 的 useThemeContext)
//   - 主内容区: 渲染子路由 (由 @solidjs/router 的 <Route> 注入, 见 app.tsx)
//   - 状态栏: 显示平台种类 + Agent 状态 (通过 useAgent)
//
// 设计要点:
//   - 纯布局, 不含业务逻辑; 业务由各页面组件实现
//   - 使用 @codepilot/ui/context 的主题 (与 AppBaseProviders 一致)
//   - 语义化标签 (<nav>/<main>/<footer>) 满足无障碍要求

import { For, Show, type JSX, type ParentProps } from "solid-js"
import { A } from "@solidjs/router"
import { useThemeContext } from "../../ui/context"
import { usePlatform, useSession, useAgent } from "../context"

// ─── 侧边栏 ────────────────────────────────────────────────────────────

function Sidebar(): JSX.Element {
  const theme = useThemeContext()
  const session = useSession()
  const platform = usePlatform()

  return (
    <nav class="app-layout__sidebar" aria-label="会话导航">
      <div class="app-layout__sidebar-header">
        <A href="/" class="app-layout__brand">
          CodePilot
        </A>
        <button
          class="app-layout__theme-btn"
          onClick={() => theme.toggleMode()}
          title="切换主题"
          aria-label="切换主题"
        >
          {theme.mode() === "dark" ? "🌙" : "☀️"}
        </button>
      </div>

      <div class="app-layout__sidebar-actions">
        <button
          class="app-layout__new-session"
          onClick={() => void session.createSession()}
        >
          + 新建会话
        </button>
      </div>

      <ul class="app-layout__session-list" role="list">
        <For each={session.sessions()}>
          {(s) => (
            <li>
              <A
                href={`/session/${s.id}`}
                class="app-layout__session-item"
                activeClass="app-layout__session-item--active"
              >
                <span class="app-layout__session-title">{s.title}</span>
              </A>
            </li>
          )}
        </For>
      </ul>

      <div class="app-layout__sidebar-footer">
        <span class="app-layout__platform-tag">[{platform.kind}]</span>
      </div>
    </nav>
  )
}

// ─── 状态栏 ────────────────────────────────────────────────────────────

function StatusBar(): JSX.Element {
  const agent = useAgent()
  return (
    <footer class="app-layout__statusbar" role="contentinfo">
      <Show when={agent.isStreaming()} fallback={<span>就绪</span>}>
        <span class="app-layout__status app-layout__status--streaming">
          生成中…
        </span>
      </Show>
      <Show when={agent.error()}>
        <span class="app-layout__status app-layout__status--error">
          错误: {agent.error()}
        </span>
      </Show>
    </footer>
  )
}

// ─── 布局组件 ──────────────────────────────────────────────────────────

/**
 * 应用布局 — 侧边栏 + 主内容区 + 状态栏。
 *
 * 主内容区由 SolidJS Router 的子路由渲染 (props.children)。
 */
export function AppLayout(props: ParentProps): JSX.Element {
  return (
    <div class="app-layout">
      <Sidebar />
      <main class="app-layout__main" role="main">
        {props.children}
      </main>
      <StatusBar />
    </div>
  )
}
