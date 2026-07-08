// @codepilot/desktop - Electron 主进程入口 (ADR-026 Option 1)
//
// 参考: OpenCode packages/desktop/src/main/index.ts (Electron 42.3.3)
// 设计: sidecar 用 utilityProcess.fork 内嵌; OpenTUI dylib 通过 FFI 加载;
//       6 矩阵打包由 electron-builder.yml 配置;
//       通信: utilityProcess 原生 IPC (T5.3 / #24, 替代 HTTP + Basic Auth).
//
// 注意: 实际打包需 CI 环境 (electron + electron-builder 安装), 本文件仅为代码骨架。

import { randomUUID } from "node:crypto"
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join, resolve, isAbsolute } from "node:path"
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, Notification, shell } from "electron"
import contextMenu from "electron-context-menu"

import { createMenu } from "./menu"
import {
  getLastFocusedWindow,
  registerRendererProtocol,
  setBackgroundColor,
  setAppQuitting,
  setDockIcon,
  restoreMainWindows,
  setWindowRegistryPersistence,
  setDebugBgMode,
} from "./window"
import {
  createElectronKVStoreBackend,
  createKVStoreWindowPersistence,
  getDefaultServerUrl,
  setDefaultServerUrl,
  type KVStoreBackend,
} from "./store"
import {
  createUpdater,
  createElectronUpdaterBackend,
  createMemoryUpdaterBackend,
  type UpdaterController,
  type UpdateStatus,
} from "./updater"
import {
  createDefaultSidecarClient,
  callSidecar,
  clearSidecarEndpoint,
  getSidecarEndpoint,
  isSidecarReady,
  killSidecar,
  setSidecarClient,
  SidecarNotReadyError,
  type SidecarStatus,
} from "./sidecar-client"
import { initProviders, type DesktopProviders } from "./provider-layers"

// ─── 常量 (来自 OpenCode constants.ts, 与 ADR-026 Decision 一致) ──────────

// 后台调试模式: --debug-bg
//   窗口隐藏启动, 采集截图/DOM/console 日志/renderer 日志后退出
//   可配合 --debug-output <dir> 指定输出目录
//   可配合 --debug-wait <ms> 指定采集前等待时间 (默认 5000ms)
const DEBUG_BG = process.argv.includes("--debug-bg")
const DEBUG_OUTPUT = (() => {
  const idx = process.argv.indexOf("--debug-output")
  const raw = idx >= 0 && idx + 1 < process.argv.length ? process.argv[idx + 1]! : process.cwd()
  // 必须解析为绝对路径 — main() 中会 process.chdir(homedir()), 相对路径会失效
  return isAbsolute(raw) ? raw : resolve(process.cwd(), raw)
})()
const DEBUG_WAIT = (() => {
  const idx = process.argv.indexOf("--debug-wait")
  const raw = idx >= 0 && idx + 1 < process.argv.length ? process.argv[idx + 1] : "5000"
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : 5000
})()

const CHANNEL = (() => {
  const raw = process.env.CODEPILOT_CHANNEL
  if (raw === "dev" || raw === "beta" || raw === "prod") return raw
  return "dev"
})()

const APP_NAMES: Record<string, string> = {
  dev: "CodePilot Dev",
  beta: "CodePilot Beta",
  prod: "CodePilot",
}
const APP_IDS: Record<string, string> = {
  dev: "ai.codepilot.desktop.dev",
  beta: "ai.codepilot.desktop.beta",
  prod: "ai.codepilot.desktop",
}
const TEST_ONBOARDING = process.env.CODEPILOT_TEST_ONBOARDING === "1"
const pendingDeepLinks: string[] = []

// ─── IPC handler 状态 (供 handler 读写, 部分 handler 在 sidecar 启动前注册) ──
// sidecar 端口/密码/进程状态由 sidecar-client 模块管理 (T5.4)
const pickedFileTokens = new Map<string, Array<{ path: string; name: string; size: number }>>()
let pinchZoomEnabled = true
let zoomFactor = 1.0
let titlebarTheme: { mode: "light" | "dark" } | null = null

function emitDeepLinks(urls: string[]) {
  if (urls.length === 0) return
  pendingDeepLinks.push(...urls)
  const win = getLastFocusedWindow()
  if (win) win.webContents.send("deep-link", urls)
}

// ─── IPC handlers (来自 OpenCode ipc.ts, 与 preload.ts 暴露 API 完全对齐) ──
// 注册 59 个 handler (56 ipcMain.handle + 3 ipcMain.on), 满足 P1-F03 ≥35 要求。
// (#25 修复, 2026-07-07: 38 → 43; T5.4 修复, 2026-07-07: 43 → 50; T5.6 修复, 2026-07-07: 50 → 59, 补齐 9 Provider init handler)
// 分类: sidecar/store/window/dialog/shell/zoom/titlebar/debug/CodePilot 业务。
// 实现策略: sidecar HTTP 通信经 sidecar-client 模块; sidecar 未就绪时优雅降级。
function registerIpcHandlers(kvStore: KVStoreBackend, updater: UpdaterController, providers: DesktopProviders) {
  // ─── Sidecar 生命周期管理 (T5.4: kill-sidecar 真实实现) ──────────────
  ipcMain.handle("kill-sidecar", () => {
    const result = killSidecar()
    console.log("[main] kill-sidecar", result)
  })
  ipcMain.handle("await-initialization", async (): Promise<{
    url: string
    username: string | null
    password: string | null
  }> => {
    // T5.3: 轮询等待 sidecar 就绪 (utilityProcess IPC, 替代 HTTP+Basic Auth)
    // sidecar 启动后由 setSidecarClient 注入全局, isSidecarReady() 返回 true
    const deadline = Date.now() + 30_000
    while (!isSidecarReady() && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    const endpoint = getSidecarEndpoint()
    if (endpoint.port === null) {
      throw new Error("sidecar startup timeout (T5.2 utilityProcess.fork 未落地)")
    }
    // IPC 模式: endpoint.port = 0 (占位值, 表示 IPC 直连, 无 HTTP 端口)
    // 返回 ipc:// 协议标识, 渲染进程据此判断通信方式
    return {
      url: endpoint.port === 0 ? "ipc://sidecar" : `http://127.0.0.1:${endpoint.port}`,
      username: null,
      password: endpoint.password,
    }
  })

  // ─── Deep Links ────────────────────────────────────────────────────
  ipcMain.handle("consume-initial-deep-links", () => pendingDeepLinks.splice(0))

  // ─── Server URL (electron-store persistence, T3.7) ──────────────────
  ipcMain.handle("get-default-server-url", () => {
    // 环境变量优先, 其次 electron-store 持久化值
    return process.env.CODEPILOT_SERVER_URL ?? getDefaultServerUrl(kvStore)
  })
  ipcMain.handle("set-default-server-url", (_event, url: string | null) => {
    setDefaultServerUrl(kvStore, url)
  })

  // ─── T5.6: 5 核心 Provider 本地持久化 IPC (非内存 signal) ──────────
  // TuiConfig / SDK / Project / KV / Toast — electron-store 持久化后端
  ipcMain.handle("tui-config:get", (_event, key?: string): unknown => {
    return key ? providers.tuiConfig.get(key) : providers.tuiConfig.getAll()
  })
  ipcMain.handle("tui-config:update", (_event, patch: Record<string, unknown>): void => {
    providers.tuiConfig.update(patch as Partial<{ mouse: boolean; leader_timeout: number }>)
  })
  ipcMain.handle("workspace:list", (): Array<{ id: string; info: unknown }> => {
    return providers.project.list() as Array<{ id: string; info: unknown }>
  })
  ipcMain.handle("workspace:register", (_event, id: string, info: unknown): void => {
    providers.project.register({ id, info })
  })
  ipcMain.handle("workspace:get-current", (): string | undefined => {
    return providers.project.getCurrent()
  })
  ipcMain.handle("workspace:set-current", (_event, id: string): void => {
    providers.project.setCurrent(id)
  })
  ipcMain.handle("toast:show", (_event, message: string, variant?: "info" | "success" | "warn" | "error"): string => {
    return providers.toast.show(message, variant)
  })
  ipcMain.handle("toast:list", () => providers.toast.list())
  ipcMain.handle("toast:dismiss", (_event, id: string): void => {
    providers.toast.dismiss(id)
  })

  // ─── Store (electron-store 持久化, T3.7) ─────────────────────────────
  ipcMain.handle("store-get", (_event, name: string, key: string): string | null => {
    return kvStore.get(name, key)
  })
  ipcMain.handle("store-set", (_event, name: string, key: string, value: string) => {
    kvStore.set(name, key, value)
  })
  ipcMain.handle("store-delete", (_event, name: string, key: string) => {
    kvStore.delete(name, key)
  })
  ipcMain.handle("store-clear", (_event, name: string) => {
    kvStore.clear(name)
  })
  ipcMain.handle("store-keys", (_event, name: string): string[] => {
    return kvStore.keys(name)
  })
  ipcMain.handle("store-length", (_event, name: string): number => {
    return kvStore.length(name)
  })

  // ─── Window ────────────────────────────────────────────────────────
  ipcMain.handle("get-window-count", () => BrowserWindow.getAllWindows().length)
  ipcMain.handle("get-window-id", () => randomUUID())
  ipcMain.handle("get-window-focused", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    return win?.isFocused() ?? false
  })
  ipcMain.handle("set-window-focus", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    win?.focus()
  })
  ipcMain.handle("show-window", () => {
    const win = getLastFocusedWindow()
    if (win) {
      win.show()
      win.focus()
    }
  })

  // ─── Dialogs (T2.6 §1.4: 文件/目录选择器) ──────────────────────────
  ipcMain.handle(
    "open-directory-picker",
    async (_event, opts?: { multiple?: boolean; title?: string; defaultPath?: string }) => {
      const result = await dialog.showOpenDialog({
        properties: [opts?.multiple ? "multiSelections" : "openDirectory"].filter(Boolean) as never[],
        title: opts?.title ?? "Choose folder",
        defaultPath: opts?.defaultPath,
      })
      if (result.canceled) return null
      if (opts?.multiple) return result.filePaths
      return result.filePaths[0] ?? null
    },
  )

  ipcMain.handle(
    "open-file-picker",
    async (
      _event,
      opts?: { multiple?: boolean; title?: string; defaultPath?: string; extensions?: string[] },
    ): Promise<{
      token: string
      files: Array<{ path: string; name: string; size: number }>
    } | null> => {
      const { statSync } = await import("node:fs")
      const result = await dialog.showOpenDialog({
        properties: [opts?.multiple ? "multiSelections" : "openFile"].filter(Boolean) as never[],
        title: opts?.title ?? "Choose file",
        defaultPath: opts?.defaultPath,
        filters: opts?.extensions?.length ? [{ name: "Custom", extensions: opts.extensions }] : undefined,
      })
      if (result.canceled) return null
      const token = randomUUID()
      const files = result.filePaths.map((path) => {
        const stat = statSync(path)
        return { path, name: path.split(/[\\/]/).pop() ?? path, size: stat.size }
      })
      pickedFileTokens.set(token, files)
      return { token, files }
    },
  )

  ipcMain.handle("read-picked-file", async (_event, _token: string, path: string): Promise<ArrayBuffer> => {
    const { readFile } = await import("node:fs/promises")
    const buffer = await readFile(path)
    return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength)
  })

  ipcMain.handle("release-picked-files", (_event, token: string) => {
    pickedFileTokens.delete(token)
  })

  // ─── File System (P1-8: 文件树遍历 + 文件读取) ──────────────────────
  // fs:list  — 列出目录内容 (目录优先, 隐藏文件/node_modules 过滤)
  // fs:read  — 读取文件内容为 utf-8 文本 (只读预览)
  ipcMain.handle(
    "fs:list",
    async (
      _event,
      dirPath: string,
    ): Promise<Array<{ name: string; path: string; type: "file" | "dir" }>> => {
      const { readdir } = await import("node:fs/promises")
      try {
        const entries = await readdir(dirPath, { withFileTypes: true })
        const result: Array<{ name: string; path: string; type: "file" | "dir" }> = []
        for (const entry of entries) {
          // 过滤隐藏文件 (以 . 开头) 和 node_modules / .git 等
          if (entry.name.startsWith(".") || entry.name === "node_modules") continue
          const fullPath = join(dirPath, entry.name)
          const isDir = entry.isDirectory()
          result.push({
            name: entry.name,
            path: fullPath,
            type: isDir ? "dir" : "file",
          })
        }
        // 目录优先, 然后按名称排序 (大小写不敏感)
        result.sort((a, b) => {
          if (a.type !== b.type) return a.type === "dir" ? -1 : 1
          return a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
        })
        return result
      } catch (error) {
        console.error("[main] fs:list failed", { dirPath, error })
        return []
      }
    },
  )

  ipcMain.handle("fs:read", async (_event, filePath: string): Promise<string> => {
    const { readFile } = await import("node:fs/promises")
    try {
      return await readFile(filePath, "utf-8")
    } catch (error) {
      console.error("[main] fs:read failed", { filePath, error })
      throw error
    }
  })

  ipcMain.handle(
    "save-file-picker",
    async (_event, opts?: { title?: string; defaultPath?: string }): Promise<string | null> => {
      const result = await dialog.showSaveDialog({
        title: opts?.title ?? "Save file",
        defaultPath: opts?.defaultPath,
      })
      if (result.canceled) return null
      return result.filePath ?? null
    },
  )

  // ─── Shell / Notification ──────────────────────────────────────────
  ipcMain.on("open-link", (_event, url: string) => {
    void shell.openExternal(url)
  })

  ipcMain.handle("open-path", async (_event, path: string, _app?: string): Promise<void> => {
    await shell.openPath(path)
  })

  ipcMain.on("show-notification", (_event, title: string, body?: string) => {
    // T5.4: 使用 electron Notification API 显示系统通知 (非仅 console.log)
    if (!Notification.isSupported()) {
      console.warn("[main] notification not supported, falling back to log", { title, body })
      return
    }
    const notification = new Notification({ title, body })
    notification.show()
  })

  // ─── Relaunch ──────────────────────────────────────────────────────
  ipcMain.on("relaunch", () => {
    setAppQuitting()
    app.relaunch()
    app.exit(0)
  })

  // ─── Zoom (与 pinch-zoom-enabled-changed / zoom-factor-changed 事件配合) ─
  ipcMain.handle("get-zoom-factor", (event) => event.sender.getZoomFactor())
  ipcMain.handle("set-zoom-factor", (event, factor: number) => {
    event.sender.setZoomFactor(factor)
    zoomFactor = factor
    event.sender.send("zoom-factor-changed", factor)
  })
  ipcMain.handle("get-pinch-zoom-enabled", () => pinchZoomEnabled)
  ipcMain.handle("set-pinch-zoom-enabled", (event, enabled: boolean) => {
    pinchZoomEnabled = enabled
    event.sender.send("pinch-zoom-enabled-changed", enabled)
  })

  // ─── Titlebar / Background ─────────────────────────────────────────
  ipcMain.handle("set-titlebar", (event, theme: { mode: "light" | "dark" }) => {
    // T5.4: 应用主题到原生 title bar (非仅丢弃参数)
    const win = BrowserWindow.fromWebContents(event.sender)
    titlebarTheme = theme
    // 设置原生主题源 (影响 macOS title bar + Windows title bar overlay 颜色)
    nativeTheme.themeSource = theme.mode
    // Windows: 更新 title bar overlay 颜色 (frameless 窗口)
    if (win && process.platform === "win32" && !win.isDestroyed()) {
      win.setTitleBarOverlay({
        color: theme.mode === "dark" ? "#0d1117" : "#ffffff",
        symbolColor: theme.mode === "dark" ? "#e6edf3" : "#1f2328",
      })
    }
  })
  ipcMain.handle("set-background-color", (_event, color: string) => {
    setBackgroundColor(color)
  })

  // ─── Debug / Fatal Errors ──────────────────────────────────────────
  ipcMain.handle("export-debug-logs", async (): Promise<string> => {
    // T5.4: 收集 debug 日志 (从 electron-log 日志目录读取)
    try {
      const { readFile } = await import("node:fs/promises")
      const logDir = app.getPath("logs")
      const logFile = join(logDir, "main.log")
      const content = await readFile(logFile, "utf-8")
      // 返回最后 1000 行日志 (避免过大)
      const lines = content.split("\n").slice(-1000)
      return JSON.stringify({
        logFile,
        lines,
        timestamp: new Date().toISOString(),
        appVersion: app.getVersion(),
        platform: process.platform,
      })
    } catch (error) {
      return JSON.stringify({
        error: error instanceof Error ? error.message : String(error),
        timestamp: new Date().toISOString(),
        appVersion: app.getVersion(),
        platform: process.platform,
      })
    }
  })
  ipcMain.handle(
    "record-fatal-renderer-error",
    (
      _event,
      error: { error: string; url: string; version?: string; platform: string; os?: string },
    ) => {
      console.error("[main] fatal renderer error", error)
    },
  )

  // ─── CodePilot 业务 API (T5.4: sidecar HTTP 通信经 sidecar-client 模块) ──
  // sidecar 就绪时通过 HTTP 调用 core 服务; 未就绪时优雅降级返回空值 + 日志警告。
  ipcMain.handle("session:list", async (): Promise<Array<{ id: string; title?: string; updatedAt?: string }>> => {
    try {
      return await callSidecar<Array<{ id: string; title?: string; updatedAt?: string }>>("/sessions")
    } catch (error) {
      if (error instanceof SidecarNotReadyError) {
        console.warn("[main] session:list: sidecar not ready, returning empty list")
        return []
      }
      console.error("[main] session:list failed", error)
      return []
    }
  })
  ipcMain.handle(
    "session:create",
    async (_event, title?: string): Promise<{ id: string }> => {
      return await callSidecar<{ id: string }>("/sessions", {
        method: "POST",
        body: { title },
      })
    },
  )
  ipcMain.handle("session:delete", async (_event, id: string): Promise<void> => {
    // body 必须包含 id: callSidecar 不会从 path 提取 :id, 需在 params 中显式传递
    // (sidecar-entry.ts session:delete 期望 { id: string })
    await callSidecar<void>(`/sessions/${encodeURIComponent(id)}`, {
      method: "DELETE",
      body: { id },
    })
  })
  ipcMain.handle(
    "session:update",
    async (_event, id: string, updates: { title?: string }): Promise<void> => {
      // body 必须包含 id: callSidecar 不会从 path 提取 :id, 需在 params 中显式传递
      // (sidecar-entry.ts session:update 期望 { id: string, title: string })
      await callSidecar<void>(`/sessions/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: { id, ...updates },
      })
    },
  )
  ipcMain.handle("config:get", async (_event, key?: string): Promise<unknown> => {
    try {
      const query = key ? `?key=${encodeURIComponent(key)}` : ""
      return await callSidecar<unknown>(`/config${query}`)
    } catch (error) {
      if (error instanceof SidecarNotReadyError) {
        console.warn("[main] config:get: sidecar not ready, returning null")
        return null
      }
      console.error("[main] config:get failed", error)
      return null
    }
  })
  ipcMain.handle("config:set", async (_event, key: string, value: unknown): Promise<void> => {
    await callSidecar<void>("/config", {
      method: "PUT",
      body: { key, value },
    })
  })
  ipcMain.handle("config:reset", async (): Promise<void> => {
    await callSidecar<void>("/config/reset", { method: "POST" })
  })
  ipcMain.handle(
    "provider:list",
    async (): Promise<Array<{ id: string; name: string; enabled: boolean }>> => {
      try {
        return await callSidecar<Array<{ id: string; name: string; enabled: boolean }>>("/providers")
      } catch (error) {
        if (error instanceof SidecarNotReadyError) {
          console.warn("[main] provider:list: sidecar not ready, returning empty list")
          return []
        }
        console.error("[main] provider:list failed", error)
        return []
      }
    },
  )
  ipcMain.handle(
    "provider:test",
    async (_event, id: string): Promise<{ ok: boolean; error?: string }> => {
      try {
        return await callSidecar<{ ok: boolean; error?: string }>(
          `/providers/${encodeURIComponent(id)}/test`,
          { method: "POST" },
        )
      } catch (error) {
        if (error instanceof SidecarNotReadyError) {
          return { ok: false, error: "sidecar not ready" }
        }
        return {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        }
      }
    },
  )
  ipcMain.handle("provider:set-default", async (_event, id: string): Promise<void> => {
    await callSidecar<void>("/providers/default", {
      method: "PUT",
      body: { id },
    })
  })
  ipcMain.handle("tool:list", async (): Promise<Array<{ name: string; description: string }>> => {
    try {
      return await callSidecar<Array<{ name: string; description: string }>>("/tools")
    } catch (error) {
      if (error instanceof SidecarNotReadyError) {
        console.warn("[main] tool:list: sidecar not ready, returning empty list")
        return []
      }
      console.error("[main] tool:list failed", error)
      return []
    }
  })
  ipcMain.handle(
    "llm:complete",
    async (_event, prompt: string, opts?: { model?: string; provider?: string }): Promise<string> => {
      try {
        const result = await callSidecar<{ text: string }>("/llm/complete", {
          method: "POST",
          body: { prompt, model: opts?.model, provider: opts?.provider },
        })
        return result?.text ?? ""
      } catch (error) {
        if (error instanceof SidecarNotReadyError) {
          console.warn("[main] llm:complete: sidecar not ready, returning empty string")
          return ""
        }
        console.error("[main] llm:complete failed", error)
        return ""
      }
    },
  )

  // ─── Agent Stream (P1-2.2: 流式 AI 回复 IPC 转发) ──────────────────
  // agent:stream:start — 调用 sidecar agent:run RPC (立即返回 streamStarted),
  //   实际 AgentEvent 流通过 sidecarClient.onEvent → webContents.send 异步推送。
  //   事件转发在 main() 中全局注册 (广播到所有 BrowserWindow, 单窗口场景下无歧义)。
  //   sidecar 未就绪时抛错, renderer 的 Promise.reject 触发错误 UI;
  //   流式过程中的错误通过 agent:stream:error 事件推送。
  ipcMain.handle(
    "agent:stream:start",
    async (
      _event,
      params: { prompt: string; sessionId: string; goalMode?: boolean; goal?: string },
    ): Promise<void> => {
      try {
        await callSidecar<{ ok: boolean; streamStarted: boolean }>("/agent/run", {
          method: "POST",
          body: params,
        })
      } catch (error) {
        if (error instanceof SidecarNotReadyError) {
          console.warn("[main] agent:stream:start: sidecar not ready")
          throw new Error("sidecar not ready")
        }
        console.error("[main] agent:stream:start failed", error)
        throw error
      }
    },
  )

  // ─── Auto Updater (T3.8: electron-updater IPC) ─────────────────────
  ipcMain.handle("updater:check", async () => {
    await updater.checkForUpdates()
    return updater.getStatus()
  })
  ipcMain.handle("updater:download", async () => {
    await updater.downloadUpdate()
    return updater.getStatus()
  })
  ipcMain.handle("updater:install", () => {
    updater.quitAndInstall()
  })
  ipcMain.handle("updater:get-status", () => {
    return updater.getStatus()
  })
  // 订阅状态变化: 立即发送当前状态 + 后续变化通过 event.sender.send 推送
  ipcMain.handle("updater:subscribe", (event) => {
    event.sender.send("updater:status", updater.getStatus())
    const unsubscribe = updater.onStatusChange((status: UpdateStatus) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send("updater:status", status)
      }
    })
    // 窗口关闭时取消订阅
    event.sender.once("destroyed", unsubscribe)
  })
}

// ─── 主流程 ────────────────────────────────────────────────────────────
async function main() {
  contextMenu({ showSaveImageAs: true, showLookUpSelection: false, showSearchWithGoogle: false })

  // macOS apps run in `/` which can break ripgrep path resolution.
  try {
    process.chdir(homedir())
  } catch {}

  process.env.CODEPILOT_DISABLE_EMBEDDED_WEB_UI = "true"

  const appId = app.isPackaged ? APP_IDS[CHANNEL] : APP_IDS.dev
  const onboardingTestRoot = ((): string | undefined => {
    if (!TEST_ONBOARDING) return
    const root = join(tmpdir(), `codepilot-onboarding-${randomUUID()}`)
    rmSync(root, { recursive: true, force: true })
    for (const dir of ["data", "config", "cache", "state", "desktop", "session"]) {
      mkdirSync(join(root, dir), { recursive: true })
    }
    process.env.CODEPILOT_DB = ":memory:"
    process.env.XDG_DATA_HOME = join(root, "data")
    process.env.XDG_CONFIG_HOME = join(root, "config")
    process.env.XDG_CACHE_HOME = join(root, "cache")
    process.env.XDG_STATE_HOME = join(root, "state")
    return root
  })()

  app.setName(app.isPackaged ? APP_NAMES[CHANNEL] : APP_NAMES.dev)
  app.setAppUserModelId(appId)
  app.setPath(
    "userData",
    onboardingTestRoot ? join(onboardingTestRoot, "desktop") : join(app.getPath("appData"), appId),
  )
  if (onboardingTestRoot) app.setPath("sessionData", join(onboardingTestRoot, "session"))

  console.log("[main] app starting", {
    version: app.getVersion(),
    packaged: app.isPackaged,
    channel: CHANNEL,
    onboardingTest: Boolean(onboardingTestRoot),
  })

  if (!app.requestSingleInstanceLock()) {
    app.quit()
    return
  }

  app.on("second-instance", (_event, argv: string[]) => {
    const urls = argv.filter((arg) => arg.startsWith("codepilot://"))
    if (urls.length) {
      console.log("[main] deep link received via second-instance", { urls })
      emitDeepLinks(urls)
    }
    const win = getLastFocusedWindow()
    if (win) {
      win.show()
      win.focus()
    }
  })

  app.on("open-url", (event, url: string) => {
    event.preventDefault()
    console.log("[main] deep link received via open-url", { url })
    emitDeepLinks([url])
  })

  app.on("before-quit", () => setAppQuitting())
  app.on("will-quit", () => setAppQuitting())

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      setAppQuitting()
      void app.exit(0)
    })
  }

  await app.whenReady()

  // T3.7: 初始化 electron-store 持久化后端
  const kvStore = await createElectronKVStoreBackend()

  // T5.6: 初始化 5 核心 Provider (真实持久化, 非内存 signal)
  // 解决 audit-v2 #63 / C10: 28 层 Provider init 返回内存 signal
  // 5 核心 Provider (TuiConfig/SDK/Project/KV/Toast) 接入 electron-store 持久化后端
  // 其余 23 层保留 TUI 端内存 signal (任务约束: 优先核心 5 个)
  const providers = initProviders(kvStore)
  console.log("[main] 5 核心 Provider 初始化完成 (electron-store 持久化)", {
    tuiConfig: providers.tuiConfig.getAll(),
    sdkUrl: providers.sdk.getUrl(),
    workspaceCount: providers.project.list().length,
    kvKeys: providers.kv.keys().length,
  })

  // T3.8: 初始化 auto-updater (仅 packaged 时实际生效)
  // 容错: electron-updater autoUpdater 在 dev/未打包环境下可能为 undefined,
  // 初始化失败时降级为 memory backend (避免主进程 crash 阻断 dev 启动)
  let updater: UpdaterController
  try {
    const updaterBackend = app.isPackaged
      ? await createElectronUpdaterBackend()
      : createMemoryUpdaterBackend()
    updater = createUpdater(updaterBackend)
  } catch (err) {
    console.warn(
      "[main] updater 初始化失败, 降级为 memory backend:",
      String(err),
    )
    updater = createUpdater(createMemoryUpdaterBackend())
  }

  app.setAsDefaultProtocolClient("codepilot")
  registerRendererProtocol()
  setDockIcon()

  // T3.7: 注入窗口注册表持久化 (必须在 restoreMainWindows 之前)
  setWindowRegistryPersistence(createKVStoreWindowPersistence(kvStore))

  registerIpcHandlers(kvStore, updater, providers)

  // T5.3: 启动 sidecar (utilityProcess.fork + 原生 IPC, 替代 HTTP + Basic Auth)
  // 解决 audit-v2 #24 (P1 严重, HTTP+Basic Auth 未接入) + G.3-P1-03
  // 设计:
  //   - 主进程通过 utilityProcess.fork 启动 sidecar-entry.js 子进程
  //   - 父子进程通过 postMessage / on('message') 进行 RPC 通信
  //   - 父子进程信任关系, 无需 Basic Auth (utilityProcess 自带进程级隔离)
  //   - sidecar 启动失败时主进程不阻塞, 业务 IPC handler 优雅降级 (返回空值)
  //
  // Task 1.3.2 (S3 可观测性): 主进程不装配 core Effect Layer (纯 Electron IPC),
  // Telemetry 由 sidecar 内的 AppBaseLive 提供 (1.3.3 已合并 TelemetryNoopLive)。
  // TODO: wire real Telemetry when Desktop DB sink / OTLP 后端就绪 — 届时在 sidecar
  // 装配处改为 Layer.provide(TelemetryLive(), RealBackendLive) 并接入 export pipeline。
  // sidecar-entry.js 路径解析:
  //   - 开发模式: electron-vite 构建产物 out/main/sidecar-entry.js
  //   - 打包模式: app.asar/out/main/sidecar-entry.js (app.getAppPath())
  const sidecarEntryPath = resolveSidecarEntryPath()
  if (sidecarEntryPath) {
    try {
      const sidecarClient = createDefaultSidecarClient(sidecarEntryPath, {
        startTimeoutMs: 10_000,
        requestTimeoutMs: 30_000,
      })
      sidecarClient.onStatusChange((status: SidecarStatus) => {
        console.log("[main] sidecar status:", status)
        if (status === "crashed") {
          // sidecar 崩溃, 清除全局状态以便 await-initialization 返回错误
          setSidecarClient(null)
        }
      })
      sidecarClient.onEvent((event) => {
        if (event.event === "ready") {
          console.log("[main] sidecar ready (utilityProcess IPC)", event.payload)
        } else if (event.event === "error") {
          console.error("[main] sidecar error event:", event.payload)
        }
      })
      // P1-2.2: 转发 sidecar agent 流式事件到所有 renderer (全局广播)
      // sidecar agent:run RPC 立即返回, AgentEvent 流通过 parentPort 异步推送;
      // 此处监听 sidecar 事件, 转发为 webContents.send 到所有打开的 BrowserWindow。
      // 全局广播策略 (非 per-renderer 监听):
      //   - 单窗口场景下无歧义 (spec P1-2.2 允许此简化)
      //   - 无需管理监听器生命周期 (无内存泄漏风险)
      //   - sidecar 事件无 correlation ID, 多窗口并发流会交错 (已知限制, P1 阶段可接受)
      sidecarClient.onEvent((event) => {
        if (event.event === "agent:delta") {
          const agentEvent = event.payload
          for (const win of BrowserWindow.getAllWindows()) {
            if (!win.isDestroyed()) {
              win.webContents.send("agent:stream:delta", agentEvent)
            }
          }
        } else if (event.event === "agent:end") {
          for (const win of BrowserWindow.getAllWindows()) {
            if (!win.isDestroyed()) {
              win.webContents.send("agent:stream:end")
            }
          }
        } else if (event.event === "agent:error") {
          const payload = event.payload as { message?: string } | undefined
          const message = payload?.message ?? "unknown agent error"
          for (const win of BrowserWindow.getAllWindows()) {
            if (!win.isDestroyed()) {
              win.webContents.send("agent:stream:error", message)
            }
          }
        }
      })
      // 注册到全局, 使 callSidecar / isSidecarReady / killSidecar 可用
      setSidecarClient(sidecarClient)
      // 异步启动 sidecar (不阻塞主进程窗口创建)
      void sidecarClient.start().catch((err) => {
        console.error("[main] sidecar start failed:", err)
        setSidecarClient(null)
      })
    } catch (err) {
      console.error("[main] sidecar client init failed:", err)
      clearSidecarEndpoint()
    }
  } else {
    console.warn("[main] sidecar-entry.js not found, sidecar disabled")
    clearSidecarEndpoint()
  }

  // 恢复主窗口 + 创建应用菜单
  if (DEBUG_BG) {
    setDebugBgMode(true)
    console.log("[main] debug-bg mode active", { output: DEBUG_OUTPUT, waitMs: DEBUG_WAIT })
  }

  const windows = restoreMainWindows()
  if (windows.length) {
    createMenu({
      trigger: (id: string) => {
        const win = getLastFocusedWindow()
        if (win) win.webContents.send("menu-command", id)
      },
      relaunch: () => {
        setAppQuitting()
        app.relaunch()
        app.exit(0)
      },
    })
  }

  // 后台调试模式: 采集诊断信息后退出
  if (DEBUG_BG && windows.length > 0) {
    void runDebugCapture(windows[0]!).catch((err) => {
      console.error("[main] debug capture failed:", err)
      app.exit(1)
    })
  }
}

/**
 * 解析 sidecar-entry.js 绝对路径 (T5.3).
 *
 * 优先级:
 * 1. 开发模式: __dirname + '/sidecar-entry.js' (electron-vite out/main/)
 * 2. 打包模式: app.getAppPath() + '/out/main/sidecar-entry.js'
 *
 * @returns sidecar-entry.js 绝对路径, 不存在返回 null
 */
function resolveSidecarEntryPath(): string | null {
  // __dirname 在 ESM 中可用 (electron-vite 编译为 CJS 风格)
  const devPath = join(__dirname, "sidecar-entry.js")
  if (existsSync(devPath)) return devPath
  // 打包模式 fallback (app.asar 内)
  const prodPath = join(app.getAppPath(), "out", "main", "sidecar-entry.js")
  if (existsSync(prodPath)) return prodPath
  return null
}

// ─── 后台调试采集 (--debug-bg) ────────────────────────────────────────────
//
// 设计:
//   1. 窗口隐藏启动 (setDebugBgMode(true) 已在 main() 中调用)
//   2. 等待页面加载完成 + 额外等待 DEBUG_WAIT ms (让 renderer bootstrap 跑完)
//   3. 采集: 截图 (PNG) + DOM outerHTML + renderer console 日志 + renderer 内部日志
//   4. 写入报告文件 (JSON) + 截图文件 (PNG)
//   5. 退出进程 (exit code 0=正常, 1=异常)
//
// 输出文件:
//   <DEBUG_OUTPUT>/desktop-debug-report.json — 完整诊断报告
//   <DEBUG_OUTPUT>/desktop-debug-screenshot.png — 窗口截图
//
// 用法:
//   npx electron out/main/index.js --debug-bg [--debug-output <dir>] [--debug-wait <ms>]

interface DebugReport {
  timestamp: string
  appVersion: string
  platform: string
  arch: string
  electronVersion: string
  nodeVersion: string
  debugWaitMs: number
  windowBounds: { x: number; y: number; width: number; height: number }
  windowVisible: boolean
  preloadPath: string | null
  pageUrl: string
  pageTitle: string
  domOuterHTML: string
  rendererLogs: Array<{ level: string; message: string; timestamp: string }>
  mainProcessLogs: string[]
  didFailLoad: { errorCode: number; errorDescription: string; validatedURL: string } | null
  crashed: { reason: string; exitCode: number } | null
  apiAvailable: boolean
  screenshotPath: string
  reportPath: string
}

async function runDebugCapture(win: BrowserWindow): Promise<void> {
  const mainProcessLogs: string[] = []
  let didFailLoad: { errorCode: number; errorDescription: string; validatedURL: string } | null = null
  let crashed: { reason: string; exitCode: number } | null = null

  // 收集 renderer console 日志 (Electron 42: 使用 event 对象属性)
  win.webContents.on("console-message", (event) => {
    const e = event as unknown as {
      level: number | string
      message: string
      lineNumber: number
      sourceId: string
    }
    // Electron 42: level 可能是数字 (0-3) 或字符串 ("verbose"/"info"/"warning"/"error")
    const levelStr =
      typeof e.level === "string"
        ? e.level
        : ["verbose", "info", "warning", "error"][e.level] ?? "unknown"
    mainProcessLogs.push(`[renderer:${levelStr}] ${e.message} (${e.sourceId}:${e.lineNumber})`)
  })

  win.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL) => {
    didFailLoad = { errorCode, errorDescription, validatedURL }
    console.error("[debug-bg] did-fail-load:", { errorCode, errorDescription, validatedURL })
  })

  win.webContents.on("render-process-gone", (_event, details) => {
    crashed = { reason: details.reason, exitCode: details.exitCode }
    console.error("[debug-bg] render-process-gone:", details)
  })

  // 等待页面加载完成
  console.log("[debug-bg] waiting for page to finish loading...")
  await new Promise<void>((resolve) => {
    let done = false
    const finish = () => {
      if (!done) { done = true; resolve() }
    }
    win.webContents.once("did-finish-load", finish)
    win.webContents.once("did-fail-load", finish)
    // 超时保底 (10s)
    setTimeout(finish, 10_000)
  })

  // 额外等待, 让 renderer bootstrap + sidecar 初始化跑完
  console.log(`[debug-bg] page loaded, waiting ${DEBUG_WAIT}ms for renderer to settle...`)
  await new Promise((resolve) => setTimeout(resolve, DEBUG_WAIT))

  console.log("[debug-bg] capturing diagnostics...")

  // 采集 DOM + renderer 日志 + API 可用性
  const diagResult = await win.webContents.executeJavaScript(`
    (function() {
      var logs = [];
      try {
        logs = window.__codepilotRendererLogs || [];
      } catch(e) { logs = [{level:'error', message:'cannot read __codepilotRendererLogs: ' + e.message, timestamp: new Date().toISOString()}]; }
      var apiOk = false;
      try {
        apiOk = typeof window.api === 'object' && window.api !== null && typeof window.api.awaitInitialization === 'function';
      } catch(e) {}
      return {
        domOuterHTML: document.documentElement.outerHTML,
        rendererLogs: logs,
        pageTitle: document.title || '',
        pageUrl: window.location.href,
        apiAvailable: apiOk
      };
    })()
  `).catch((err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err)
    return {
      domOuterHTML: `<error>executeJavaScript failed: ${msg}</error>`,
      rendererLogs: [],
      pageTitle: "",
      pageUrl: "",
      apiAvailable: false,
    }
  })

  // 采集截图
  const screenshotPath = join(DEBUG_OUTPUT, "desktop-debug-screenshot.png")
  let screenshotSaved = false
  try {
    const image = await win.webContents.capturePage()
    writeFileSync(screenshotPath, image.toPNG())
    screenshotSaved = true
    console.log("[debug-bg] screenshot saved:", screenshotPath)
  } catch (err) {
    console.error("[debug-bg] screenshot failed:", err)
  }

  // 预加载路径
  let preloadPath: string | null = null
  try {
    preloadPath = (win.webContents as unknown as { preloadURL?: string }).preloadURL ?? null
  } catch {}

  const report: DebugReport = {
    timestamp: new Date().toISOString(),
    appVersion: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    electronVersion: process.versions.electron ?? "unknown",
    nodeVersion: process.versions.node ?? "unknown",
    debugWaitMs: DEBUG_WAIT,
    windowBounds: win.getBounds(),
    windowVisible: win.isVisible(),
    preloadPath,
    pageUrl: diagResult.pageUrl,
    pageTitle: diagResult.pageTitle,
    domOuterHTML: diagResult.domOuterHTML,
    rendererLogs: diagResult.rendererLogs,
    mainProcessLogs,
    didFailLoad,
    crashed,
    apiAvailable: diagResult.apiAvailable,
    screenshotPath: screenshotSaved ? screenshotPath : "<capture failed>",
    reportPath: join(DEBUG_OUTPUT, "desktop-debug-report.json"),
  }

  // 写入报告
  const reportPath = join(DEBUG_OUTPUT, "desktop-debug-report.json")
  try {
    writeFileSync(reportPath, JSON.stringify(report, null, 2))
    console.log("[debug-bg] report saved:", reportPath)
  } catch (err) {
    console.error("[debug-bg] report write failed:", err)
  }

  // 摘要输出到 stdout
  console.log("[debug-bg] ===== SUMMARY =====")
  console.log("[debug-bg] pageUrl:", report.pageUrl)
  console.log("[debug-bg] pageTitle:", report.pageTitle)
  console.log("[debug-bg] apiAvailable:", report.apiAvailable)
  console.log("[debug-bg] didFailLoad:", report.didFailLoad)
  console.log("[debug-bg] crashed:", report.crashed)
  console.log("[debug-bg] rendererLogs count:", report.rendererLogs.length)
  console.log("[debug-bg] mainProcessLogs count:", report.mainProcessLogs.length)
  console.log("[debug-bg] DOM length:", report.domOuterHTML.length)
  if (report.rendererLogs.length > 0) {
    console.log("[debug-bg] renderer logs (last 10):")
    for (const log of report.rendererLogs.slice(-10)) {
      console.log(`  [${log.level}] ${log.message}`)
    }
  }
  if (report.mainProcessLogs.length > 0) {
    console.log("[debug-bg] main process logs (last 10):")
    for (const log of report.mainProcessLogs.slice(-10)) {
      console.log(`  ${log}`)
    }
  }
  console.log("[debug-bg] screenshot:", screenshotSaved ? screenshotPath : "<failed>")
  console.log("[debug-bg] report:", reportPath)
  console.log("[debug-bg] ===== DONE =====")

  // 退出
  setAppQuitting()
  app.exit(0)
}

// 启动入口
void main().catch((error) => {
  console.error("[main] fatal", error)
  app.exit(1)
})
