// platform-adapter.ts — ElectronAPI → PlatformAPI 适配器 (P1-5)
//
// 职责:
//   - resolveElectronAPI(): 从 window.api 获取 ElectronAPI (缺失时抛错)
//   - electronPlatformAPI: PlatformAPI 适配器 (ElectronAPI 子集, 供 @codepilot/app 使用)
//   - useElectronAPI(): 返回完整 ElectronAPI (供 desktop 特有组件使用)
//   - DesktopThemeSync: 主题持久化 + data-theme + 原生 titlebar/背景色同步
//
// 设计:
//   - ElectronAPI 是 PlatformAPI 的超集, electronPlatformAPI 直接转发 (类型 narrowing)
//   - 模块加载时解析 window.api; 缺失时抛错, 由 renderer.ts 动态 import 的 catch 捕获
//     显示 FatalError HTML (等价于原 App.tsx 的 FatalError 行为)
//   - desktop 特有组件 (Updater/Onboarding/ProviderConfig/FileTree) 需要 PlatformAPI
//     子集之外的方法 (openDirectoryPicker/listDir/updater*/provider*),
//     通过 useElectronAPI() 直接访问完整 ElectronAPI
//   - @codepilot/ui 的 ThemeContextProvider 仅管理 signal (无持久化/DOM 应用),
//     desktop 需在 AppBaseProviders 内部用 DesktopThemeSync 补齐持久化 + 原生窗口同步

import { createEffect, onMount, type JSX } from "solid-js"
import { useThemeContext } from "../ui/context"
import type { PlatformAPI } from "./context"
import type { ElectronAPI } from "../preload"

// ─── ElectronAPI 解析 ──────────────────────────────────────────────────

/**
 * 从 window.api 获取 ElectronAPI。
 * 缺失时抛错 (preload 未加载或 contextBridge 失败)。
 */
function resolveElectronAPI(): ElectronAPI {
  const api = (window as unknown as { api?: ElectronAPI }).api
  if (!api) {
    throw new Error(
      "window.api 不可用 — preload 脚本未加载或 contextBridge 失败。",
    )
  }
  return api
}

/**
 * 模块加载时解析一次。
 * 缺失时抛错, 由 renderer.ts 动态 import 的 .catch 捕获渲染 FatalError HTML。
 */
const electronAPI = resolveElectronAPI()

// ─── PlatformAPI 适配器 (@codepilot/app 使用) ──────────────────────────

/**
 * electronPlatformAPI — ElectronAPI 的 PlatformAPI 子集适配器。
 *
 * ElectronAPI 完全满足 PlatformAPI 接口 (超集), 直接赋值即可。
 * @codepilot/app 的 PlatformProvider/SessionProvider/AgentProvider 通过此适配器
 * 访问 awaitInitialization / storeGet/Set / 会话 CRUD / Agent 流。
 */
export const electronPlatformAPI: PlatformAPI = electronAPI

// ─── 完整 ElectronAPI 访问 (desktop 特有组件使用) ──────────────────────

/**
 * useElectronAPI — 返回完整 ElectronAPI。
 *
 * 供 desktop 特有组件 (Updater/Onboarding/ProviderConfig/FileTree) 使用,
 * 这些组件需要 PlatformAPI 子集之外的方法 (openDirectoryPicker、listDir、
 * updater、provider、getConfig 等)。
 */
export function useElectronAPI(): ElectronAPI {
  return electronAPI
}

// ─── 主题持久化 + 原生窗口同步 ─────────────────────────────────────────

/** 主题对应的窗口背景色 (与 app.css 中 --background-base 一致)。 */
const THEME_BACKGROUND_COLORS: Record<"dark" | "light", string> = {
  dark: "#1a1a1a",
  light: "#ffffff",
}

/**
 * DesktopThemeSync — 主题持久化 + 原生 titlebar/背景色同步。
 *
 * @codepilot/ui 的 ThemeContextProvider 仅管理 signal (无持久化/DOM 应用),
 * desktop 需补齐 (迁移自原 context/Theme.tsx):
 *   1. onMount: 读取 storeGet("theme","current") 覆盖初始主题
 *   2. createEffect: 主题变化时同步:
 *      - document.documentElement.dataset.theme (CSS 变量切换)
 *      - setTitlebar (原生 titlebar 同步)
 *      - setBackgroundColor (窗口背景色同步)
 *      - storeSet (持久化)
 *
 * 必须在 ThemeContextProvider 内部使用 (AppBaseProviders 已包含)。
 * titlebar/背景色/持久化失败不阻塞 UI (CSS 变量切换始终生效)。
 */
export function DesktopThemeSync(): JSX.Element {
  const theme = useThemeContext()

  // 加载持久化主题偏好 (首次启动无偏好时保持默认暗色)
  onMount(() => {
    void electronAPI
      .storeGet("theme", "current")
      .then((stored) => {
        if (stored === "light" || stored === "dark") {
          theme.setMode(stored)
        }
      })
      .catch(() => {
        // 读取持久化失败, 保持默认暗色
      })
  })

  // 主题变化时同步副作用 (data-theme + titlebar + 背景色 + 持久化)
  createEffect(() => {
    const mode = theme.mode()
    document.documentElement.dataset.theme = mode
    void electronAPI.setTitlebar({ mode }).catch(() => {})
    void electronAPI
      .setBackgroundColor(THEME_BACKGROUND_COLORS[mode])
      .catch(() => {})
    void electronAPI.storeSet("theme", "current", mode).catch(() => {})
  })

  return null
}
