/**
 * 国际化上下文 Provider（P8-1）。
 *
 * 为 DOM 渲染端提供多语言支持（18 语言），基于 SolidJS 响应式原语实现。
 *
 * 设计说明:
 * - 自包含实现（不依赖 @solid-primitives/i18n 运行时），使用 createSignal +
 *   createContext + useContext，API 对齐 @solid-primitives/i18n 的 createI18nContext。
 * - @solid-primitives/i18n 已在 package.json 声明为依赖（网络恢复后可迁移）。
 * - t() 在被调用时读取 locale() signal，在 JSX 渲染或 createMemo 内自动建立
 *   响应式订阅，setLocale 后所有依赖 t() 的视图自动重渲染。
 * - 支持 {param} 占位符插值，例如 "Welcome, {name}!"。
 * - 缺失 key 自动 fallback 到 en 字典，仍缺失则返回 key 本身。
 *
 * @example
 * <I18nProvider dictionaries={dictionaries} initialLocale="zh" storageKey="locale">
 *   <App />
 * </I18nProvider>
 *
 * const { t, locale, setLocale } = useI18n()
 * t("app.title")               // "CodePilot CLI"
 * t("app.welcome", { name })   // "欢迎使用 CodePilot，{name}"
 */

import {
  createSignal,
  createContext,
  useContext,
  type ParentProps,
  type JSX,
} from "solid-js"

// ─── Locale 常量与类型 ─────────────────────────────────────────────────

/**
 * 支持的 18 种语言。
 *
 * 排序: en (默认) → 中文系列 → CJK → 欧洲主要语言 → 其他。
 * RTL 语言: ar (阿拉伯语)。
 */
export const LOCALES = [
  "en",
  "zh",
  "zh-tw",
  "ja",
  "ko",
  "de",
  "fr",
  "es",
  "ru",
  "pt-br",
  "it",
  "ar",
  "bs",
  "da",
  "no",
  "pl",
  "th",
  "tr",
] as const

/** Locale 类型（18 种语言的字符串联合）。 */
export type Locale = (typeof LOCALES)[number]

/** 默认 Locale（fallback 语言）。 */
export const DEFAULT_LOCALE: Locale = "en"

/** 字典类型: 扁平 key → 带占位符的字符串。 */
export type LocaleDictionary = Record<string, string>

// ─── 上下文值接口 ─────────────────────────────────────────────────────

/**
 * i18n 上下文值。
 *
 * 由 useI18n() 返回，提供翻译函数与 locale 控制。
 */
export interface I18nContextValue {
  /**
   * 翻译函数。读取当前 locale 的字典，缺失时 fallback 到 en，仍缺失返回 key。
   * 在 JSX 或 createMemo 内调用时自动响应 locale 变化。
   *
   * @param key 字典 key（如 "app.title"）
   * @param params 插值参数（如 { name: "Alice" } 替换 "{name}"）
   */
  readonly t: (key: string, params?: Record<string, string | number>) => string
  /** 当前 locale（响应式 signal getter）。 */
  readonly locale: () => Locale
  /** 设置 locale（同时触发持久化，若配置了 storageKey）。 */
  readonly setLocale: (locale: Locale) => void
  /** 可用 locale 列表（来自 dictionaries 的 key 顺序）。 */
  readonly locales: readonly Locale[]
}

// ─── 纯函数: 插值与翻译 ───────────────────────────────────────────────

/**
 * 将 {param} 占位符替换为实际值。
 *
 * @param raw 原始字符串（如 "Welcome, {name}!"）
 * @param params 参数映射（如 { name: "Alice" }）
 * @returns 替换后的字符串（如 "Welcome, Alice!"）；未命中的占位符保留原样
 */
export function interpolate(
  raw: string,
  params: Record<string, string | number>,
): string {
  return raw.replace(/\{(\w+)\}/g, (_, key: string) => {
    const v = params[key]
    return v === undefined ? `{${key}}` : String(v)
  })
}

/**
 * 纯翻译函数（无副作用，便于测试）。
 *
 * 查找顺序: dictionaries[locale][key] → dictionaries[en][key] → key 本身。
 *
 * @param dictionaries 所有语言的字典
 * @param locale 当前 locale
 * @param key 翻译 key
 * @param params 插值参数（可选）
 */
export function translate(
  dictionaries: Record<Locale, LocaleDictionary>,
  locale: Locale,
  key: string,
  params?: Record<string, string | number>,
): string {
  const dict = dictionaries[locale]
  const enDict = dictionaries[DEFAULT_LOCALE]
  const raw = dict?.[key] ?? enDict?.[key] ?? key
  return params ? interpolate(raw, params) : raw
}

// ─── 初始 locale 解析 ─────────────────────────────────────────────────

/**
 * 解析初始 locale（优先级: storageKey 持久化值 > initialLocale > 默认 en）。
 *
 * SSR 安全: typeof localStorage 检查避免非浏览器环境报错。
 */
export function resolveInitialLocale(
  initialLocale?: Locale,
  storageKey?: string,
): Locale {
  if (storageKey && typeof localStorage !== "undefined") {
    try {
      const stored = localStorage.getItem(storageKey)
      if (stored && LOCALES.includes(stored as Locale)) {
        return stored as Locale
      }
    } catch {
      // localStorage 不可用（隐私模式等），忽略
    }
  }
  return initialLocale ?? DEFAULT_LOCALE
}

// ─── i18n 状态工厂（无 JSX，便于测试） ────────────────────────────────

/**
 * 创建 i18n 状态（signal + t + setLocale），不含 Context 装配。
 *
 * 供 I18nProvider 内部使用，也导出供单元测试在 createRoot 内验证响应式行为。
 *
 * @param dictionaries 所有语言字典
 * @param initialLocale 初始 locale
 * @param storageKey 持久化 localStorage key（可选）
 */
export function createI18nState(
  dictionaries: Record<Locale, LocaleDictionary>,
  initialLocale: Locale = DEFAULT_LOCALE,
  storageKey?: string,
): I18nContextValue {
  const locales = Object.keys(dictionaries) as Locale[]
  const [locale, setLocaleState] = createSignal<Locale>(
    resolveInitialLocale(initialLocale, storageKey),
  )

  const t = (key: string, params?: Record<string, string | number>): string => {
    return translate(dictionaries, locale(), key, params)
  }

  const setLocale = (next: Locale): void => {
    setLocaleState(next)
    if (storageKey && typeof localStorage !== "undefined") {
      try {
        localStorage.setItem(storageKey, next)
      } catch {
        // 持久化失败不阻塞 UI
      }
    }
  }

  return { t, locale, setLocale, locales }
}

// ─── Context + Provider + Hook ────────────────────────────────────────

const I18nContext = createContext<I18nContextValue>()

/** I18nProvider 属性。 */
export interface I18nProviderProps extends ParentProps {
  /** 所有语言的字典（至少包含 en）。 */
  readonly dictionaries: Record<Locale, LocaleDictionary>
  /** 初始 locale，默认 "en"（若 storageKey 有持久化值则优先恢复）。 */
  readonly initialLocale?: Locale
  /** localStorage 持久化 key（设置后 setLocale 会写入 localStorage）。 */
  readonly storageKey?: string
}

/**
 * i18n 上下文 Provider。
 *
 * @example
 * <I18nProvider dictionaries={dictionaries} initialLocale="zh" storageKey="locale">
 *   <App />
 * </I18nProvider>
 */
export function I18nProvider(props: I18nProviderProps): JSX.Element {
  const state = createI18nState(
    props.dictionaries,
    props.initialLocale ?? DEFAULT_LOCALE,
    props.storageKey,
  )

  return (
    <I18nContext.Provider value={state}>
      {props.children}
    </I18nContext.Provider>
  )
}

/**
 * 获取 i18n 上下文值；未在 I18nProvider 内使用时抛错。
 *
 * @returns { t, locale, setLocale, locales }
 */
export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext)
  if (!ctx) {
    throw new Error("useI18n must be used within an I18nProvider")
  }
  return ctx
}
