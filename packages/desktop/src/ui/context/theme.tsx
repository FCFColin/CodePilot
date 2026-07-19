/**
 * 主题上下文 Provider（SolidJS createSignal + createContext）。
 *
 * 为 DOM 渲染端提供主题模式（dark/light）和解析后的 ThemeDefinition。
 * 使用 createSignal 保持响应式；toggleMode 切换暗/亮主题。
 *
 * 与 TUI 的 ThemeProvider 区别：
 * - TUI 使用 createSimpleContext（OpenTUI 环境）
 * - ui 包使用标准 SolidJS createContext（DOM 环境，供 Desktop 使用）
 */

import {
  createSignal,
  createContext,
  useContext,
  type ParentProps,
  type JSX,
} from "solid-js"
import { getDefaultTheme, type ThemeDefinition } from "../theme"
import type { ThemeMode } from "../types"

/** 主题上下文值。 */
export interface ThemeContextValue {
  /** 当前主题模式。 */
  readonly mode: () => ThemeMode
  /** 当前主题定义（根据 mode 解析）。 */
  readonly theme: () => ThemeDefinition
  /** 直接设置主题模式。 */
  readonly setMode: (mode: ThemeMode) => void
  /** 在 dark/light 之间切换。 */
  readonly toggleMode: () => void
}

const ThemeContext = createContext<ThemeContextValue>()

/** ThemeContextProvider 属性。 */
export interface ThemeContextProviderProps extends ParentProps {
  /** 初始主题模式，默认 dark。 */
  readonly initialMode?: ThemeMode
}

/**
 * 主题上下文 Provider。
 *
 * @example
 * <ThemeContextProvider initialMode="dark">
 *   <App />
 * </ThemeContextProvider>
 */
export function ThemeContextProvider(props: ThemeContextProviderProps): JSX.Element {
  const [mode, setMode] = createSignal<ThemeMode>(props.initialMode ?? "dark")

  const value: ThemeContextValue = {
    mode,
    theme: () => getDefaultTheme(mode()),
    setMode,
    toggleMode: () => setMode((m) => (m === "dark" ? "light" : "dark")),
  }

  return (
    <ThemeContext.Provider value={value}>{props.children}</ThemeContext.Provider>
  )
}

/** 获取主题上下文值；未在 Provider 内使用时抛错。 */
export function useThemeContext(): ThemeContextValue {
  const ctx = useContext(ThemeContext)
  if (!ctx) {
    throw new Error("useThemeContext must be used within a ThemeContextProvider")
  }
  return ctx
}
