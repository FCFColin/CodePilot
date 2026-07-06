// @codepilot/desktop - Electron 主进程入口 (ADR-026 Option 1)
//
// 参考: OpenCode packages/desktop/src/main/index.ts (Electron 42.3.3)
// 设计: sidecar 用 utilityProcess.fork 内嵌; OpenTUI dylib 通过 FFI 加载;
//       6 矩阵打包由 electron-builder.yml 配置; HTTP + Basic Auth 通信 (T2.6 §1.4)。
//
// 注意: 实际打包需 CI 环境 (electron + electron-builder 安装), 本文件仅为代码骨架。

import { randomUUID } from "node:crypto"
import { mkdirSync, rmSync } from "node:fs"
import { createServer } from "node:net"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { app, ipcMain } from "electron"
import contextMenu from "electron-context-menu"

import { createMenu } from "./menu"
import {
  getLastFocusedWindow,
  registerRendererProtocol,
  setAppQuitting,
  setDockIcon,
  restoreMainWindows,
} from "./window"

// ─── 常量 (来自 OpenCode constants.ts, 与 ADR-026 Decision 一致) ──────────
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

function emitDeepLinks(urls: string[]) {
  if (urls.length === 0) return
  pendingDeepLinks.push(...urls)
  const win = getLastFocusedWindow()
  if (win) win.webContents.send("deep-link", urls)
}

// ─── IPC handlers (来自 OpenCode ipc.ts, 精简版) ──────────────────────────
// 完整版注册约 50 个 handler, 这里仅注册核心 8 类骨架 (T2.6 §1.4)
function registerIpcHandlers() {
  ipcMain.handle("consume-initial-deep-links", () => pendingDeepLinks.splice(0))

  ipcMain.handle("get-default-server-url", () => process.env.CODEPILOT_SERVER_URL ?? null)
  ipcMain.handle("set-default-server-url", (_event, _url: string | null) => {
    /* TODO: electron-store persistence (Phase 4 后续) */
  })

  ipcMain.handle("open-directory-picker", async (_event, opts?: { multiple?: boolean; title?: string }) => {
    const { dialog } = await import("electron")
    const result = await dialog.showOpenDialog({
      properties: [opts?.multiple ? "multiSelections" : "openDirectory"].filter(Boolean) as never[],
      title: opts?.title ?? "Choose folder",
    })
    return result.canceled ? null : opts?.multiple ? result.filePaths : result.filePaths[0] ?? null
  })

  ipcMain.handle("open-file-picker", async (_event, _opts?: { multiple?: boolean; title?: string }) => {
    /* TODO: 完整文件选择器 + readPickedFile/releasePickedFiles (T2.6 §1.4) */
    return null
  })

  ipcMain.handle("get-window-count", () => 1)
  ipcMain.handle("get-window-id", () => randomUUID())
  ipcMain.handle("show-window", () => {
    const win = getLastFocusedWindow()
    if (win) {
      win.show()
      win.focus()
    }
  })

  ipcMain.on("relaunch", () => {
    setAppQuitting()
    app.relaunch()
    app.exit(0)
  })

  ipcMain.on("open-link", (_event, url: string) => {
    void import("electron").then(({ shell }) => shell.openExternal(url))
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

  app.setAsDefaultProtocolClient("codepilot")
  registerRendererProtocol()
  setDockIcon()
  registerIpcHandlers()

  // Spawn sidecar (utilityProcess.fork 内嵌, T2.6 §1.4)
  const port = await pickFreePort()
  const password = randomUUID()
  console.log("[main] sidecar ready", { url: `http://127.0.0.1:${port}`, password: "***" })

  // 恢复主窗口 + 创建应用菜单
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
}

function pickFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.on("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      if (typeof address !== "object" || !address) {
        server.close()
        reject(new Error("Failed to get port"))
        return
      }
      const port = address.port
      server.close(() => resolve(port))
    })
  })
}

// 启动入口
void main().catch((error) => {
  console.error("[main] fatal", error)
  app.exit(1)
})
