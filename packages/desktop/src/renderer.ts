// @codepilot/desktop - 渲染进程入口 (ADR-026 Option 1)
//
// 设计原则:
//   1. 即时渲染 — 页面加载后立刻显示 loading 态, 绝不出现白/黑屏。
//   2. 容错优先 — window.api 不存在或 IPC 调用失败时, 降级显示错误信息而非崩溃。
//   3. 诊断友好 — 收集 renderer 日志, 供后台调试模式 (--debug-bg) 提取。

// ─── 即时渲染: 在任何异步操作之前写入 loading UI ───────────────────────
const root = document.getElementById("root")
if (!root) {
  // 如果 #root 都不存在, 说明 HTML 加载出了问题, 直接写 body
  document.body.innerHTML = renderFatalErrorHTML("#root element not found in DOM")
} else {
  renderLoading()
}

// ─── 收集 renderer 端日志 (供 --debug-bg 通过 executeJavaScript 提取) ──────
interface RendererLogEntry {
  readonly level: string
  readonly message: string
  readonly timestamp: string
}
const rendererLogs: RendererLogEntry[] = []
;(globalThis as Record<string, unknown>).__codepilotRendererLogs = rendererLogs

function pushLog(level: string, ...args: unknown[]): void {
  const message = args
    .map((a) => {
      if (a instanceof Error) return `${a.name}: ${a.message}\n${a.stack ?? ""}`
      if (typeof a === "object") {
        try {
          return JSON.stringify(a)
        } catch {
          return String(a)
        }
      }
      return String(a)
    })
    .join(" ")
  rendererLogs.push({ level, message, timestamp: new Date().toISOString() })
  // 同步输出到 DevTools console
  const fn =
    level === "error"
      ? console.error
      : level === "warn"
        ? console.warn
        : console.log
  fn(`[renderer] ${message}`)
}

// ─── 渲染函数 ──────────────────────────────────────────────────────────

function renderLoading(): void {
  if (!root) return
  root.innerHTML = `
    <div id="app" style="height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#0d1117;color:#e6edf3;font-family:system-ui,-apple-system,sans-serif">
      <div style="margin-bottom:1rem">
        <div style="width:40px;height:40px;border:3px solid #30363d;border-top-color:#58a6ff;border-radius:50%;animation:spin 0.8s linear infinite"></div>
      </div>
      <h1 style="margin:0 0 0.5rem 0;font-size:1.5rem;font-weight:600">CodePilot Desktop</h1>
      <p style="margin:0;opacity:0.6;font-size:0.875rem">正在初始化…</p>
    </div>
    <style>@keyframes spin{to{transform:rotate(360deg)}}</style>
  `
}

function renderReady(label: string, detail?: string): void {
  if (!root) return
  const detailHtml = detail
    ? `<p style="margin:0.5rem 0 0 0;opacity:0.5;font-size:0.75rem;font-family:monospace;max-width:600px;word-break:break-all">${escapeHtml(detail)}</p>`
    : ""
  root.innerHTML = `
    <div id="app" style="height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#0d1117;color:#e6edf3;font-family:system-ui,-apple-system,sans-serif">
      <h1 style="margin:0 0 0.5rem 0;font-size:1.5rem;font-weight:600">CodePilot Desktop</h1>
      <p style="margin:0;opacity:0.8;font-size:0.875rem">${escapeHtml(label)}</p>
      ${detailHtml}
    </div>
  `
}

function renderError(title: string, detail: string): void {
  if (!root) return
  root.innerHTML = `
    <div id="app" style="height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#0d1117;color:#f85149;font-family:system-ui,-apple-system,sans-serif;padding:2rem;box-sizing:border-box">
      <h1 style="margin:0 0 0.5rem 0;font-size:1.25rem;font-weight:600;color:#f85149">⚠ ${escapeHtml(title)}</h1>
      <p style="margin:0;opacity:0.7;font-size:0.8125rem;font-family:monomial,monospace;max-width:600px;word-break:break-all;white-space:pre-wrap">${escapeHtml(detail)}</p>
    </div>
  `
}

function renderFatalErrorHTML(message: string): string {
  return `
    <div style="height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#0d1117;color:#f85149;font-family:system-ui,sans-serif;padding:2rem;box-sizing:border-box">
      <h1 style="margin:0 0 0.5rem 0;font-size:1.25rem">⚠ Fatal Renderer Error</h1>
      <p style="margin:0;opacity:0.7;font-family:monospace;font-size:0.8125rem">${escapeHtml(message)}</p>
    </div>
  `
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

// ─── 启动流程 ──────────────────────────────────────────────────────────

async function bootstrap(): Promise<void> {
  // 检查 preload 是否成功注入 window.api
  const api = (window as { api?: Record<string, unknown> }).api
  if (!api || typeof api.onDeepLink !== "function") {
    pushLog("error", "window.api 不可用 — preload 脚本未加载或 contextBridge 失败")
    renderError(
      "Preload 脚本未加载",
      "window.api 未定义。可能原因:\n1. preload 路径不匹配\n2. sandbox 限制\n3. contextBridge 异常\n\n请检查主进程日志中 preload 相关错误。",
    )
    return
  }

  // 监听 deep links
  try {
    api.onDeepLink((urls: unknown) => {
      pushLog("log", "deep links received:", urls)
    })
  } catch (err) {
    pushLog("warn", "onDeepLink 注册失败:", err)
  }

  // 监听菜单命令
  try {
    api.onMenuCommand((id: unknown) => {
      pushLog("log", "menu command:", id)
    })
  } catch (err) {
    pushLog("warn", "onMenuCommand 注册失败:", err)
  }

  // 等待 sidecar 就绪
  try {
    const awaitInit = api.awaitInitialization as
      | (() => Promise<{ url: string; username: string | null; password: string | null }>)
      | undefined
    if (typeof awaitInit !== "function") {
      throw new Error("awaitInitialization handler 不可用")
    }
    const server = await awaitInit()
    pushLog("log", "sidecar ready:", server.url)
    renderReady(`已连接: ${server.url}`, `通信方式: ${server.url.startsWith("ipc://") ? "utilityProcess IPC" : "HTTP"}`)
  } catch (error) {
    const detail = error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error)
    pushLog("error", "sidecar initialization failed:", detail)
    renderError("Sidecar 初始化失败", `${detail}\n\n应用 UI 仍可使用, 但后端功能不可用。`)
  }
}

void bootstrap().catch((err) => {
  const detail = err instanceof Error ? `${err.message}\n${err.stack ?? ""}` : String(err)
  pushLog("error", "bootstrap uncaught:", detail)
  renderError("渲染进程启动失败", detail)
})
