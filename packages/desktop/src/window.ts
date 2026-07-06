// @codepilot/desktop - 窗口管理 + OpenTUI dylib 加载 (ADR-026 + ADR-023)
//
// 参考: OpenCode packages/desktop/src/main/windows.ts (Electron 42.3.3)
// 设计:
//   - BrowserWindow 创建 (preload + sandbox + contextIsolation)
//   - 自定义协议 codepilot://renderer 注册 (T2.6 §1.4)
//   - 窗口状态持久化 (electron-window-state)
//   - OpenTUI 8 平台 dylib 加载路径解析 (ADR-023 FFI+Zig 全量)
//
// 注意: 实际打包需 CI 环境 (electron + electron-window-state 安装), 本文件仅为代码骨架。

import { randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { dirname, isAbsolute, join, relative, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { app, BrowserWindow, nativeImage, protocol, net } from "electron"
import windowState from "electron-window-state"
import { createWindowRegistry, type WindowRegistry } from "./window-registry"

// ─── 路径常量 ─────────────────────────────────────────────────────────
const root = dirname(fileURLToPath(import.meta.url))
const rendererRoot = join(root, "../renderer")
const rendererProtocol = "codepilot"
const rendererHost = "renderer"

// ─── 协议注册 (T2.6 §1.4: 自定义协议 oc://renderer → codepilot://renderer) ──
protocol.registerSchemesAsPrivileged([
  {
    scheme: rendererProtocol,
    privileges: {
      secure: true,
      standard: true,
      supportFetchAPI: true,
    },
  },
])

// ─── 状态 ─────────────────────────────────────────────────────────────
let backgroundColor: string | undefined
let relaunchHandler = () => {
  setAppQuitting()
  app.relaunch()
  app.exit(0)
}
const windowIDs = new WeakMap<BrowserWindow, string>()
const registry: WindowRegistry<BrowserWindow> = createWindowRegistry<BrowserWindow>({
  read: () => {
    // TODO: 接入 electron-store (Phase 4 后续)
    return []
  },
  write: (_ids: string[]) => {
    // TODO: 接入 electron-store (Phase 4 后续)
  },
  cleanup: (_id: string) => {
    // TODO: 清理 window-state 文件 (Phase 4 后续)
  },
})

// ─── 公开 API ─────────────────────────────────────────────────────────
export function setRelaunchHandler(handler: () => void) {
  relaunchHandler = handler
}

export function setAppQuitting(quitting = true) {
  registry.setQuitting(quitting)
}

export function setBackgroundColor(color: string) {
  backgroundColor = color
  BrowserWindow.getAllWindows().forEach((win) => win.setBackgroundColor(color))
}

export function getBackgroundColor(): string | undefined {
  return backgroundColor
}

export function getLastFocusedWindow(): BrowserWindow | null {
  const focused = BrowserWindow.getFocusedWindow()
  if (focused) return focused
  const win = registry.lastFocused()
  if (!win || win.isDestroyed()) return null
  return win
}

export function restoreMainWindows(): BrowserWindow[] {
  const ids = registry.persisted()
  return (ids.length ? ids : [randomUUID()]).map((id) => createMainWindow(id))
}

export function setDockIcon() {
  if (process.platform !== "darwin") return
  const icon = nativeImage.createFromPath(join(iconsDir(), "dock.png"))
  if (!icon.isEmpty()) app.dock?.setIcon(icon)
}

export function createMainWindow(id: string = randomUUID()): BrowserWindow {
  const state = windowState({
    file: `window-state-${id.replace(/[^a-zA-Z0-9._-]/g, "-")}.json`,
    defaultWidth: 1280,
    defaultHeight: 800,
  })

  const win = new BrowserWindow({
    x: state.x,
    y: state.y,
    width: state.width,
    height: state.height,
    show: false,
    autoHideMenuBar: true,
    title: "CodePilot",
    icon: iconPath(),
    backgroundColor: backgroundColor ?? "#0d1117",
    ...(process.platform === "darwin"
      ? {
          titleBarStyle: "hidden" as const,
          trafficLightPosition: { x: 12, y: 14 },
        }
      : {}),
    ...(process.platform === "win32"
      ? {
          frame: false,
          titleBarStyle: "hidden" as const,
        }
      : {}),
    webPreferences: {
      preload: join(root, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  state.manage(win)
  registerWindow(win, id)
  loadWindow(win, "index.html")

  win.once("ready-to-show", () => {
    win.show()
  })

  return win
}

export function registerRendererProtocol() {
  if (protocol.isProtocolHandled(rendererProtocol)) return

  protocol.handle(rendererProtocol, async (request) => {
    const url = new URL(request.url)
    if (url.host !== rendererHost) {
      return new Response("Not found", { status: 404 })
    }

    const file = resolve(rendererRoot, `.${decodeURIComponent(url.pathname)}`)
    const rel = relative(rendererRoot, file)
    if (rel.startsWith("..") || isAbsolute(rel)) {
      return new Response("Not found", { status: 404 })
    }

    try {
      return await net.fetch(pathToFileURL(file).toString())
    } catch {
      return new Response("Not found", { status: 404 })
    }
  })
}

// ─── 内部辅助 ─────────────────────────────────────────────────────────
function registerWindow(win: BrowserWindow, id: string) {
  windowIDs.set(win, id)
  registry.register(id, win)

  win.on("focus", () => registry.focused(id))
  win.on("closed", () => registry.closed(id))
}

function iconsDir() {
  return app.isPackaged ? join(process.resourcesPath, "icons") : join(root, "../../resources/icons")
}

function iconPath() {
  const ext = process.platform === "win32" ? "ico" : "png"
  return join(iconsDir(), `icon.${ext}`)
}

function loadWindow(win: BrowserWindow, html: string) {
  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) {
    void win.loadURL(new URL(html, devUrl).toString())
    return
  }
  void win.loadURL(`${rendererProtocol}://${rendererHost}/${html}`)
}

// ─── OpenTUI dylib 加载 (ADR-023 FFI+Zig 全量路径) ──────────────────────
// OpenTUI v0.4.3 通过 npm optionalDependencies 发布 8 平台预编译 dylib:
//   - darwin-arm64 / darwin-x64  → libopentui.dylib
//   - linux-arm64-glibc / linux-arm64-musl / linux-x64-glibc / linux-x64-musl → libopentui.so
//   - win32-arm64 / win32-x64 → opentui.dll
//
// 加载策略:
//   - 开发环境: node_modules/@opentui/native-platform-<platform>/...
//   - 打包后: process.resourcesPath/opentui/native-platform-<platform>/...
//   - FFI 后端: ADR-022 Bun+Node 双栈, Node 26+ 子进程通过 node:ffi 加载 (ADR-023 R3 限制)

export type OpenTuiPlatform =
  | "darwin-arm64"
  | "darwin-x64"
  | "linux-arm64-glibc"
  | "linux-arm64-musl"
  | "linux-x64-glibc"
  | "linux-x64-musl"
  | "win32-arm64"
  | "win32-x64"

export type OpenTuiDylibInfo = {
  platform: OpenTuiPlatform
  path: string
  exists: boolean
  fileName: string
}

/**
 * 解析当前平台的 OpenTUI dylib 路径。
 * - 开发环境: 从 node_modules/@opentui/native-platform-<key> 解析
 * - 打包后: 从 process.resourcesPath/opentui/native-platform-<key> 解析
 */
export function resolveOpentuiDylib(): OpenTuiDylibInfo {
  const platform = detectOpenTuiPlatform()
  const fileName = opentuiDylibFileName(platform)
  const searchPaths = [
    // 打包后优先 (electron-builder extraResources)
    app.isPackaged ? join(process.resourcesPath, "opentui", `native-platform-${platform}`, "build", "Release") : null,
    // 开发环境: node_modules/@opentui/native-platform-<key>/build/Release
    join(root, "../../node_modules/@opentui", `native-platform-${platform}`, "build", "Release"),
    // Workspace 包路径 (monorepo)
    join(root, "../../../../node_modules/@opentui", `native-platform-${platform}`, "build", "Release"),
  ].filter((p): p is string => p !== null)

  for (const dir of searchPaths) {
    const fullPath = join(dir, fileName)
    if (existsSync(fullPath)) {
      return { platform, path: fullPath, exists: true, fileName }
    }
  }

  // 未找到, 返回第一个候选路径 (供错误消息使用)
  const fallbackDir = searchPaths[0] ?? ""
  return {
    platform,
    path: join(fallbackDir, fileName),
    exists: false,
    fileName,
  }
}

/**
 * 检测当前平台对应的 OpenTUI 平台 key (与 npm optionalDependencies 一致)。
 */
export function detectOpenTuiPlatform(): OpenTuiPlatform {
  const platform = process.platform
  const arch = process.arch

  if (platform === "darwin") {
    return arch === "arm64" ? "darwin-arm64" : "darwin-x64"
  }
  if (platform === "win32") {
    return arch === "arm64" ? "win32-arm64" : "win32-x64"
  }
  if (platform === "linux") {
    const libc = detectLinuxLibc()
    return arch === "arm64"
      ? (`linux-arm64-${libc}` as OpenTuiPlatform)
      : (`linux-x64-${libc}` as OpenTuiPlatform)
  }
  throw new Error(`Unsupported platform: ${platform}-${arch}`)
}

/**
 * 返回平台对应的 dylib 文件名。
 */
export function opentuiDylibFileName(platform: OpenTuiPlatform): string {
  if (platform.startsWith("darwin")) return "libopentui.dylib"
  if (platform.startsWith("linux")) return "libopentui.so"
  if (platform.startsWith("win32")) return "opentui.dll"
  throw new Error(`Unknown platform: ${platform}`)
}

/**
 * 检测 Linux libc 变体 (glibc vs musl)。
 * 简化版: 通过 ldd 输出判断; 失败时默认 glibc (与 OpenCode 默认一致)。
 */
function detectLinuxLibc(): "glibc" | "musl" {
  try {
    // Node 22+ 提供 process.report?.header?.glibcVersion / musl
    const report = process.report
    if (report) {
      const header = report.getHeader?.() as unknown as { glibcVersion?: string } | undefined
      if (header?.glibcVersion) return "glibc"
    }
  } catch {}
  // 兜底: Alpine (musl) 检测
  if (existsSync("/etc/alpine-release")) return "musl"
  return "glibc"
}

/**
 * @lydell/node-pty 平台二进制路径解析 (ADR-026 平台二进制处理)。
 * 与 OpenTUI 同策略: 优先打包后路径, 否则 node_modules。
 */
export function resolveNodePtyBinary(): string | null {
  const platformKey = `${process.platform}-${process.arch}`
  const searchPaths = [
    app.isPackaged ? join(process.resourcesPath, "native", `@lydell/node-pty-${platformKey}`) : null,
    join(root, "../../node_modules/@lydell", `node-pty-${platformKey}`),
  ].filter((p): p is string => p !== null)

  for (const dir of searchPaths) {
    const candidate = join(dir, "build", "Release", "pty.node")
    if (existsSync(candidate)) return candidate
  }
  return null
}

/**
 * @parcel/watcher 平台二进制路径解析。
 * @parcel/watcher 已是 @effect/platform-node-shared 的传递依赖 (bun.lock 已有),
 * 此函数仅提供打包后路径解析, 不重复声明 optionalDependencies。
 */
export function resolveParcelWatcherBinary(): string | null {
  const platformKey = `${process.platform}-${process.arch}`
  const libcSuffix = process.platform === "linux" ? `-${detectLinuxLibc()}` : ""
  const packageName = `@parcel/watcher-${platformKey}${libcSuffix}`
  const searchPaths = [
    app.isPackaged ? join(process.resourcesPath, "native", packageName) : null,
    join(root, "../../node_modules", packageName),
  ].filter((p): p is string => p !== null)

  for (const dir of searchPaths) {
    const candidate = join(dir, "build", "Release", "watcher.node")
    if (existsSync(candidate)) return candidate
  }
  return null
}
