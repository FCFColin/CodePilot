// context/Theme.tsx — 主题 Provider (P1-5)
//
// 设计:
//   - createSignal<ThemeMode>("dark" | "light") — 当前主题模式
//   - setMode: 切换 data-theme 属性 + 调用 api.setTitlebar + setBackgroundColor
//   - 持久化: api.storeGet("theme", "current") / storeSet("theme", "current", mode)
//   - 首次启动默认暗色
//
// 主题切换同步链 (setMode → applyMode):
//   1. document.documentElement.dataset.theme = mode  → CSS 变量切换
//   2. api.setTitlebar({ mode })                       → 原生 titlebar 同步
//   3. api.setBackgroundColor(color)                    → 窗口背景色同步
//   4. api.storeSet("theme", "current", mode)           → 持久化

import { createSignal, createContext, useContext, onMount, type ParentProps } from "solid-js"
import { usePlatform } from "./Platform"

export type ThemeMode = "dark" | "light"

export interface ThemeContextValue {
  readonly mode: () => ThemeMode
  readonly setMode: (mode: ThemeMode) => void
  readonly toggle: () => void
}

const ThemeContext = createContext<ThemeContextValue>()

/** 主题对应的窗口背景色 (与 app.css 中 --background-base 一致) */
const BACKGROUND_COLORS: Record<ThemeMode, string> = {
  dark: "#1a1a1a",
  light: "#ffffff",
}

/**
 * 获取主题上下文。
 * 必须在 ThemeProvider 内部调用, 否则抛错。
 */
export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext)
  if (!ctx) {
    throw new Error("useTheme must be used within ThemeProvider")
  }
  return ctx
}

/**
 * Theme Provider — 主题状态管理 + 持久化 + 原生 titlebar/窗口背景色同步。
 *
 * 生命周期:
 *   1. 初始化: 默认暗色, 立即设置 data-theme="dark" 避免 FOUC
 *   2. onMount: 读取持久化偏好 (storeGet), 覆盖初始值并同步原生窗口
 *   3. setMode/toggle: 切换主题 + 同步副作用 + 持久化
 *
 * 依赖: 必须在 PlatformProvider 内部使用 (通过 usePlatform 获取 api)。
 */
export function ThemeProvider(props: ParentProps) {
  const { api } = usePlatform()
  const [mode, setModeSignal] = createSignal<ThemeMode>("dark")

  // 立即设置默认暗色, 避免 onMount 异步加载期间 FOUC
  document.documentElement.dataset.theme = "dark"

  /**
   * 应用主题副作用: data-theme 属性 + titlebar + 背景色 + 持久化。
   * titlebar/背景色/持久化失败不阻塞 UI (CSS 变量切换始终生效)。
   */
  function applyMode(next: ThemeMode): void {
    // 1. CSS 变量切换 (主要视觉效果, 始终生效)
    document.documentElement.dataset.theme = next
    // 2. 原生 titlebar 同步
    void api.setTitlebar({ mode: next }).catch(() => {})
    // 3. 窗口背景色同步
    void api.setBackgroundColor(BACKGROUND_COLORS[next]).catch(() => {})
    // 4. 持久化
    void api.storeSet("theme", "current", next).catch(() => {})
  }

  // 加载持久化主题偏好 (首次启动无偏好时保持默认暗色)
  onMount(() => {
    void api
      .storeGet("theme", "current")
      .then((stored) => {
        const next: ThemeMode = stored === "light" ? "light" : "dark"
        setModeSignal(next)
        applyMode(next)
      })
      .catch(() => {
        // 读取持久化失败, 同步默认暗色到原生窗口
        applyMode("dark")
      })
  })

  const setMode = (next: ThemeMode) => {
    setModeSignal(next)
    applyMode(next)
  }

  const value: ThemeContextValue = {
    mode,
    setMode,
    toggle: () => setMode(mode() === "dark" ? "light" : "dark"),
  }

  return <ThemeContext.Provider value={value}>{props.children}</ThemeContext.Provider>
}
