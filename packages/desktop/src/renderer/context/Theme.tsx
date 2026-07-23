// context/theme.tsx — 命名主题上下文 (P3-3, Task 4+5 修复双主题同步)
//
// 职责:
//   - 管理 6 个内置 JSON 主题 + dark/light 常量 = 8 个核心主题 + 用户自定义主题的注册表
//   - 当前主题名 (currentThemeName) 的响应式 signal
//   - 持久化: 通过 PlatformAPI.storeGet/storeSet 保存主题名 (namespace="theme", key="name")
//     作为唯一持久化来源; DesktopThemeSync 不再写入 key="current"
//   - CSS 变量注入: createEffect 监听当前主题，将 resolveTheme() 产出的 CSS 变量
//     写入 document.documentElement.style，使主题切换即时全局生效
//   - data-theme 属性: createEffect 中统一设置 document.documentElement.dataset.theme
//   - 同步 mode 给 @codepilot/ui 的 ThemeContextProvider (保持 UI 组件兼容):
//     * createEffect 中调用 useThemeContext().setMode(theme.mode)
//     * onMount 恢复持久化主题后也同步一次
//   - 提供 useTheme() hook 供命令面板 / 设置页消费
//
// 与 @codepilot/ui/context 的 ThemeContextProvider 关系:
//   - ThemeProvider 是 Source of Truth (管理命名主题、CSS 变量、data-theme、持久化)
//   - ThemeContextProvider 仅保留为 @codepilot/ui 内部组件可能依赖的兼容层
//   - ThemeProvider 通过 useThemeContext().setMode() 双向同步 mode
//   - 所有消费者 (命令面板/toggle-theme等) 应使用 useTheme() 而非 useThemeContext()

import {
  createSignal,
  createMemo,
  createEffect,
  onMount,
  createContext,
  useContext,
  type ParentProps,
  type JSX,
} from 'solid-js';
import {
  loadBuiltinThemes,
  getThemeByName,
  loadThemeFromObject,
  resolveTheme,
  type ThemeDefinition,
  type ThemeMode,
} from '../../ui/theme';
import { usePlatform } from './Platform';
import { useThemeContext } from '../../ui/context';

// ─── 持久化键 ──────────────────────────────────────────────────────────

/** 主题持久化 namespace (与 desktop KVStoreBackend 对齐)。 */
const THEME_STORE_NAME = 'theme';
/** 主题名持久化 key (唯一持久化来源, 原 "current" key 已废弃)。 */
const THEME_NAME_KEY = 'name';
/** 默认主题名 (首次启动 / 无持久化偏好 / 名称失效时回退)。 */
const DEFAULT_THEME_NAME = 'dark';

// ─── 主题条目 (UI 列表展示用) ──────────────────────────────────────────

/** 主题列表条目。 */
export interface ThemeEntry {
  readonly name: string;
  readonly displayName: string;
  readonly mode: ThemeMode;
  readonly builtin: boolean;
}

/** 将 ThemeDefinition 投影为 ThemeEntry。 */
function toEntry(t: ThemeDefinition, builtin: boolean): ThemeEntry {
  return {
    name: t.name,
    displayName: t.displayName ?? t.name,
    mode: t.mode,
    builtin,
  };
}

// ─── 上下文值 ──────────────────────────────────────────────────────────

export interface ThemeContextValue {
  /** 所有可用主题 (内置 + 自定义)。 */
  readonly themes: () => ThemeEntry[];
  /** 内置主题列表。 */
  readonly builtinThemes: () => ThemeEntry[];
  /** 当前主题名。 */
  readonly currentThemeName: () => string;
  /** 当前主题定义 (解析后)。 */
  readonly currentTheme: () => ThemeDefinition;
  /** 当前主题模式 (dark/light)。 */
  readonly mode: () => ThemeMode;
  /** 切换到指定主题 (按名称)。未知名称时忽略并返回 false。 */
  readonly setTheme: (name: string) => boolean;
  /** 在 dark/light 之间切换到另一模式的下一个内置主题。 */
  readonly toggleMode: () => void;
  /**
   * 加载自定义主题对象 (校验后加入注册表)。
   * @param obj 主题对象 (符合 ThemeDefinition 结构)
   * @param apply 是否立即切换到该主题, 默认 true
   * @returns 校验后的 ThemeDefinition
   * @throws 结构无效时抛错
   */
  readonly loadCustomTheme: (obj: unknown, apply?: boolean) => ThemeDefinition;
}

const ThemeContext = createContext<ThemeContextValue>();

// ─── Provider ──────────────────────────────────────────────────────────

export interface ThemeProviderProps extends ParentProps {
  /** 初始主题名, 默认 "dark"。 */
  readonly initialThemeName?: string;
  /** 是否从持久化 store 恢复主题, 默认 true。 */
  readonly restorePersisted?: boolean;
}

/**
 * ThemeProvider — 命名主题上下文 Provider (Source of Truth)。
 *
 * 必须在 PlatformProvider 和 ThemeContextProvider 内部使用
 * (依赖 storeGet/storeSet 持久化 + useThemeContext 同步)。
 *
 * @example
 * <PlatformProvider platformAPI={api}>
 *   <ThemeContextProvider>
 *     <ThemeProvider>
 *       <DesktopThemeSync />
 *       <App />
 *     </ThemeProvider>
 *   </ThemeContextProvider>
 * </PlatformProvider>
 */
export function ThemeProvider(props: ThemeProviderProps): JSX.Element {
  const platform = usePlatform();
  const uiTheme = useThemeContext();

  const builtin = loadBuiltinThemes();
  const [customThemes, setCustomThemes] = createSignal<ThemeDefinition[]>([]);

  const [currentName, setCurrentName] = createSignal<string>(
    props.initialThemeName ?? DEFAULT_THEME_NAME,
  );

  const registry = createMemo<Map<string, ThemeDefinition>>(() => {
    const map = new Map<string, ThemeDefinition>();
    for (const t of builtin) map.set(t.name, t);
    for (const t of customThemes()) map.set(t.name, t);
    return map;
  });

  const currentTheme = createMemo<ThemeDefinition>(() => {
    const found = registry().get(currentName());
    return found ?? getThemeByName(DEFAULT_THEME_NAME) ?? builtin[0]!;
  });

  // ─── 持久化恢复 ────────────────────────────────────────────────────
  onMount(() => {
    if (props.restorePersisted === false) {
      uiTheme.setMode(currentTheme().mode);
      return;
    }
    void platform.api
      .storeGet(THEME_STORE_NAME, THEME_NAME_KEY)
      .then((stored) => {
        if (stored && registry().has(stored)) {
          setCurrentName(stored);
        }
      })
      .catch(() => {
        // 读取持久化失败, 保持初始主题
      })
      .finally(() => {
        uiTheme.setMode(currentTheme().mode);
      });
  });

  // ─── CSS 变量注入 + data-theme 同步 + ThemeContextProvider 同步 ──
  createEffect(() => {
    const theme = currentTheme();
    const vars = resolveTheme(theme);
    const root = document.documentElement;
    for (const [k, v] of Object.entries(vars)) {
      root.style.setProperty(k, v as string);
    }
    root.dataset.theme = theme.mode;
    root.dataset.themeName = theme.name;
    uiTheme.setMode(theme.mode);
  });

  // ─── 动作 ─────────────────────────────────────────────────────────
  const setTheme = (name: string): boolean => {
    if (!registry().has(name)) return false;
    setCurrentName(name);
    void platform.api.storeSet(THEME_STORE_NAME, THEME_NAME_KEY, name).catch(() => {
      // 持久化失败不阻塞 UI (CSS 变量已即时生效)
    });
    return true;
  };

  const toggleMode = (): void => {
    const cur = currentTheme();
    const targetMode: ThemeMode = cur.mode === 'dark' ? 'light' : 'dark';
    const next =
      builtin.find((t) => t.mode === targetMode) ??
      getThemeByName(targetMode === 'dark' ? 'dark' : 'light');
    if (next) setTheme(next.name);
  };

  const loadCustomTheme = (obj: unknown, apply = true): ThemeDefinition => {
    const def = loadThemeFromObject(obj);
    setCustomThemes((prev) => {
      const filtered = prev.filter((t) => t.name !== def.name);
      return [...filtered, def];
    });
    if (apply) setTheme(def.name);
    return def;
  };

  const value: ThemeContextValue = {
    themes: () => [
      ...builtin.map((t) => toEntry(t, true)),
      ...customThemes().map((t) => toEntry(t, false)),
    ],
    builtinThemes: () => builtin.map((t) => toEntry(t, true)),
    currentThemeName: currentName,
    currentTheme,
    mode: () => currentTheme().mode,
    setTheme,
    toggleMode,
    loadCustomTheme,
  };

  return <ThemeContext.Provider value={value}>{props.children}</ThemeContext.Provider>;
}

// ─── Hook ──────────────────────────────────────────────────────────────

/**
 * 获取命名主题上下文。必须在 ThemeProvider 内部使用, 否则抛错。
 */
export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return ctx;
}
