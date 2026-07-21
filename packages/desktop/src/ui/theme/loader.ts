/**
 * 主题加载器（对齐 OpenCode ui/src/theme/loader.ts）。
 *
 * 提供内置默认主题（dark/light）以及根据模式获取默认主题的入口。
 *
 * 5.5 资产削减后：内置 6 个 JSON 主题 + dark/light 常量 = 8 个核心主题。
 * 运行时校验/加载 API：
 *   - loadBuiltinThemes(): 返回全部内置 JSON 主题
 *   - getThemeByName(name): 按名称查找内置主题（JSON 主题 + dark/light 常量）
 *   - loadThemeFromObject(obj) / parseThemeJSON(json): 加载自定义主题
 *   - loadThemeFromJSON(pathOrUrl): 从 URL/fetch 路径异步加载主题
 *   - isValidThemeDefinition(obj): 运行时结构校验
 */

import type { ThemeMode } from '../types';
import type { ThemeDefinition } from './schema';
import { BUILTIN_THEMES } from './themes';

/** 默认暗色主题。 */
export const DARK_THEME: ThemeDefinition = {
  name: 'dark',
  mode: 'dark',
  colors: {
    background: '#0a0a0a',
    surface: '#141414',
    hover: '#1e1e1e',
    foreground: '#ededed',
    foregroundMuted: '#a0a0a0',
    foregroundSubtle: '#666666',
    border: '#2a2a2a',
    borderStrong: '#3a3a3a',
    accent: '#3b82f6',
    accentForeground: '#ffffff',
    destructive: '#ef4444',
    destructiveForeground: '#ffffff',
    success: '#22c55e',
    warning: '#f59e0b',
  },
  fonts: {
    mono: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    sans: 'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif',
  },
  radius: {
    sm: '4px',
    md: '8px',
    lg: '12px',
  },
};

/** 默认亮色主题。 */
export const LIGHT_THEME: ThemeDefinition = {
  name: 'light',
  mode: 'light',
  colors: {
    background: '#ffffff',
    surface: '#f5f5f5',
    hover: '#e5e5e5',
    foreground: '#1a1a1a',
    foregroundMuted: '#666666',
    foregroundSubtle: '#999999',
    border: '#e0e0e0',
    borderStrong: '#cccccc',
    accent: '#3b82f6',
    accentForeground: '#ffffff',
    destructive: '#ef4444',
    destructiveForeground: '#ffffff',
    success: '#22c55e',
    warning: '#f59e0b',
  },
  fonts: DARK_THEME.fonts,
  radius: DARK_THEME.radius,
};

/** 根据模式获取默认主题。 */
export function getDefaultTheme(mode: ThemeMode): ThemeDefinition {
  return mode === 'dark' ? DARK_THEME : LIGHT_THEME;
}

// ============================================================================
// 内置 JSON 主题注册表
// ============================================================================

/** ThemeColors 必需的 14 个颜色键。 */
const COLOR_KEYS = [
  'background',
  'surface',
  'hover',
  'foreground',
  'foregroundMuted',
  'foregroundSubtle',
  'border',
  'borderStrong',
  'accent',
  'accentForeground',
  'destructive',
  'destructiveForeground',
  'success',
  'warning',
] as const;

/**
 * 运行时校验一个未知对象是否符合 ThemeDefinition 结构。
 *
 * name/mode/colors 为必需；fonts/radius 缺省时由 normalizeTheme 用默认主题补齐，
 * 因此校验只要求 name/mode/colors 完整有效。
 */
export function isValidThemeDefinition(obj: unknown): obj is ThemeDefinition {
  if (typeof obj !== 'object' || obj === null) return false;
  const t = obj as Record<string, unknown>;
  if (typeof t.name !== 'string' || t.name.length === 0) return false;
  if (t.mode !== 'dark' && t.mode !== 'light') return false;
  if (typeof t.colors !== 'object' || t.colors === null) return false;
  const c = t.colors as Record<string, unknown>;
  for (const k of COLOR_KEYS) {
    if (typeof c[k] !== 'string') return false;
  }
  return true;
}

/**
 * 用默认主题补齐 fonts/radius 等可选字段，返回完整 ThemeDefinition。
 * 已存在的字段保留。
 */
function normalizeTheme(obj: unknown): ThemeDefinition {
  if (!isValidThemeDefinition(obj)) {
    throw new Error('Invalid theme definition: missing or invalid name/mode/colors');
  }
  const t = obj as ThemeDefinition;
  return {
    name: t.name,
    displayName: t.displayName,
    mode: t.mode,
    colors: t.colors,
    fonts: t.fonts ?? DARK_THEME.fonts,
    radius: t.radius ?? DARK_THEME.radius,
  };
}

/**
 * 加载所有内置 JSON 主题（6 个）。
 *
 * 返回内置主题数组的副本，调用方可安全排序/过滤而不影响注册表。
 * 加上 DARK_THEME / LIGHT_THEME 常量共 8 个核心主题。
 */
export function loadBuiltinThemes(): ThemeDefinition[] {
  return BUILTIN_THEMES.map((t) => normalizeTheme(t));
}

/**
 * 按名称查找主题（内置 JSON 主题 + 默认 dark/light 主题）。
 *
 * 查找顺序：先在 6 个 JSON 主题中匹配；未命中再回退到默认 DARK_THEME/LIGHT_THEME
 * （name 分别为 "dark"/"light"），保证默认主题名可解析。
 *
 * @returns 命中则返回主题定义副本（已 normalize），否则 undefined。
 */
export function getThemeByName(name: string): ThemeDefinition | undefined {
  const found = BUILTIN_THEMES.find((t) => t.name === name);
  if (found) return normalizeTheme(found);
  if (name === DARK_THEME.name) return normalizeTheme(DARK_THEME);
  if (name === LIGHT_THEME.name) return normalizeTheme(LIGHT_THEME);
  return undefined;
}

/**
 * 从已解析的 JS 对象加载自定义主题（校验 + 补齐可选字段）。
 *
 * 用于文件选择器返回的 JSON 内容、用户粘贴的主题对象等场景。
 *
 * @throws 当对象不符合 ThemeDefinition 结构时抛错。
 */
export function loadThemeFromObject(obj: unknown): ThemeDefinition {
  return normalizeTheme(obj);
}

/**
 * 从 JSON 字符串解析并加载主题。
 *
 * @throws 当 JSON 语法错误或结构不符合 ThemeDefinition 时抛错。
 */
export function parseThemeJSON(json: string): ThemeDefinition {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (e) {
    throw new Error(`Invalid theme JSON: ${(e as Error).message}`);
  }
  return normalizeTheme(parsed);
}

/**
 * 从 URL/路径加载 JSON 主题文件（异步）。
 *
 * 通过 fetch 拉取文本后交由 parseThemeJSON 校验。适用于 http(s):// 与
 * Electron renderer 下的 app:// / file:// 资源；Node 主进程路径读取应由
 * 调用方自行 readFile 后改用 parseThemeJSON。
 *
 * @param pathOrUrl JSON 主题文件的 URL 或可 fetch 路径
 * @throws 当 fetch 失败或内容校验失败时抛错。
 */
export async function loadThemeFromJSON(pathOrUrl: string): Promise<ThemeDefinition> {
  const res = await fetch(pathOrUrl);
  if (!res.ok) {
    throw new Error(`Failed to load theme from ${pathOrUrl}: ${res.status} ${res.statusText}`);
  }
  const text = await res.text();
  return parseThemeJSON(text);
}
