// App.tsx — 根组件 (Provider 矩阵 + ErrorBoundary)
// 对应 OpenCode packages/app/src/app.tsx 的 AppBaseProviders
//
// 设计:
//   - ErrorBoundary 包裹 (捕获渲染错误 + window.api 缺失时 PlatformProvider 抛错)
//   - Platform Provider 注入 (window.api 包装, 缺失时抛错 → FatalError)
//   - Theme / Session / Agent Provider (骨架, 后续 P1-5/P1-7/P1-6 完善)
//   - AppContent: 通过 awaitInitialization 等待 sidecar 就绪后显示 Ready
//
// Provider 嵌套顺序 (外 → 内):
//   ErrorBoundary → Platform → Theme → Session → Agent → AppContent

import {
  ErrorBoundary,
  Show,
  createSignal,
  onMount,
  type JSX,
  type ParentProps,
} from "solid-js"
import { PlatformProvider, usePlatform } from "./context/Platform"
import { ThemeProvider, useTheme } from "./context/Theme"
import { SessionProvider } from "./context/Session"
import { AgentProvider } from "./context/Agent"
import { ChatPanel } from "./components/ChatPanel"
import { FileTree } from "./components/FileTree"
import { Onboarding } from "./components/Onboarding"
import { ProviderConfig } from "./components/ProviderConfig"
import { SessionSidebar } from "./components/SessionSidebar"
import { Updater } from "./components/Updater"

// ---------------------------------------------------------------------------
// FatalError — 致命错误界面 (window.api 缺失 / 未捕获渲染错误)
// ---------------------------------------------------------------------------

function FatalError(props: { title: string; detail: string; onReset?: () => void }) {
  // 尝试上报到主进程 (window.api 可能不存在, 需兜底)
  try {
    const api = (
      window as unknown as {
        api?: {
          recordFatalRendererError?: (error: {
            error: string
            url: string
            platform: string
          }) => Promise<void>
        }
      }
    ).api
    api?.recordFatalRendererError?.({
      error: props.title,
      url: location.href,
      platform: navigator.platform,
    })
  } catch {
    // 上报失败不影响错误显示
  }

  return (
    <div class="app-fatal">
      <h1 class="app-fatal__title">⚠ {props.title}</h1>
      <pre class="app-fatal__detail">{props.detail}</pre>
      <Show when={props.onReset}>
        <button class="app-fatal__reset" onClick={() => props.onReset?.()}>
          重试
        </button>
      </Show>
    </div>
  )
}

// ---------------------------------------------------------------------------
// AppContent — 主内容 (居于 Provider 内部, 等待 sidecar 就绪)
// ---------------------------------------------------------------------------

type BootStatus = "loading" | "ready" | "error"

type MainTab = "chat" | "status" | "files"

function AppContent() {
  const platform = usePlatform()
  const theme = useTheme()
  const [status, setStatus] = createSignal<BootStatus>("loading")
  const [label, setLabel] = createSignal("正在初始化…")
  const [detail, setDetail] = createSignal<string | undefined>(undefined)
  // P1-8/P1-9: 主界面 tab 切换 + Provider 配置弹窗
  const [tab, setTab] = createSignal<MainTab>("chat")
  const [showProviders, setShowProviders] = createSignal(false)
  // P1-10: 首次启动引导 (sidecar 就绪后检查 storeGet("onboarding", "completed"))
  const [onboardingNeeded, setOnboardingNeeded] = createSignal(false)

  onMount(async () => {
    try {
      const server = await platform.api.awaitInitialization()
      const transport = server.url.startsWith("ipc://")
        ? "utilityProcess IPC"
        : "HTTP"
      setLabel(`已连接: ${server.url}`)
      setDetail(`通信方式: ${transport}`)
      setStatus("ready")
      // P1-10: sidecar 就绪后检查引导是否已完成 (非 "true" 即视为未完成)
      try {
        const completed = await platform.api.storeGet("onboarding", "completed")
        if (completed !== "true") setOnboardingNeeded(true)
      } catch {
        // 读取失败不阻塞主界面 (下次启动会再次尝试)
      }
    } catch (err) {
      const msg =
        err instanceof Error ? `${err.message}\n${err.stack ?? ""}` : String(err)
      setLabel("Sidecar 初始化失败")
      setDetail(`${msg}\n\n应用 UI 仍可使用, 但后端功能不可用。`)
      setStatus("error")
    }
  })

  return (
    <div class="app-shell">
      <header class="app-shell__header">
        <h1 class="app-shell__title">CodePilot IDE</h1>
        <Show when={status() === "ready"}>
          <nav class="app-shell__tabs">
            <button
              class="app-shell__tab"
              classList={{ "app-shell__tab--active": tab() === "chat" }}
              onClick={() => setTab("chat")}
            >
              对话
            </button>
            <button
              class="app-shell__tab"
              classList={{ "app-shell__tab--active": tab() === "status" }}
              onClick={() => setTab("status")}
            >
              状态
            </button>
            <button
              class="app-shell__tab"
              classList={{ "app-shell__tab--active": tab() === "files" }}
              onClick={() => setTab("files")}
            >
              文件树
            </button>
          </nav>
          <button
            class="app-shell__action-btn"
            onClick={() => setShowProviders(true)}
          >
            Provider 配置
          </button>
          <button
            class="app-shell__theme-btn"
            onClick={() => theme.toggle()}
            title="切换主题"
          >
            {theme.mode() === "dark" ? "🌙 暗色" : "☀️ 亮色"}
          </button>
        </Show>
      </header>
      <Updater />
      <div class="app-shell__body">
        <Show when={status() === "ready"}>
          <aside class="app-shell__sidebar">
            <SessionSidebar />
          </aside>
        </Show>
        <main class="app-shell__content">
          <Show when={status() === "loading"} fallback={null}>
            <div class="app-shell__loading">
              <div class="app-spinner" />
              <p class="app-shell__label">{label()}</p>
            </div>
          </Show>
          <Show when={status() === "ready"}>
            <Show when={tab() === "chat"}>
              <ChatPanel />
            </Show>
            <Show when={tab() === "status"}>
              <div class="app-shell__ready">
                <p class="app-shell__label">{label()}</p>
                <Show when={detail()} fallback={null}>
                  <pre class="app-shell__detail">{detail()}</pre>
                </Show>
              </div>
            </Show>
            <Show when={tab() === "files"}>
              <FileTree />
            </Show>
          </Show>
          <Show when={status() === "error"}>
            <div class="app-shell__error">
              <p class="app-shell__label app-shell__label--error">{label()}</p>
              <Show when={detail()} fallback={null}>
                <pre class="app-shell__detail">{detail()}</pre>
              </Show>
            </div>
          </Show>
        </main>
      </div>
      <Show when={showProviders()}>
        <ProviderConfig onClose={() => setShowProviders(false)} />
      </Show>
      {/* P1-10: 首次启动引导覆盖层 (未完成时显示, 完成后隐藏) */}
      <Show when={onboardingNeeded()}>
        <Onboarding onComplete={() => setOnboardingNeeded(false)} />
      </Show>
    </div>
  )
}

// ---------------------------------------------------------------------------
// App — Provider 矩阵 + ErrorBoundary
// ---------------------------------------------------------------------------

export function App(): JSX.Element {
  return (
    <ErrorBoundary
      fallback={(err: unknown, reset: () => void) => {
        const detail =
          err instanceof Error ? `${err.message}\n${err.stack ?? ""}` : String(err)
        return <FatalError title="渲染错误" detail={detail} onReset={reset} />
      }}
    >
      <PlatformProvider>
        <ThemeProvider>
          <SessionProvider>
            <AgentProvider>
              <AppContent />
            </AgentProvider>
          </SessionProvider>
        </ThemeProvider>
      </PlatformProvider>
    </ErrorBoundary>
  )
}
