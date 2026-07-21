/**
 * 主题系统入口（对齐 OpenCode ui/src/theme/index.ts）。
 *
 * 模块拆分：
 * - schema.ts: 类型定义（ThemeColors/ThemeFonts/ThemeRadius/ThemeDefinition）
 * - resolve.ts: CSS 变量名常量 + 主题解析器（resolveTheme）
 * - loader.ts: 默认主题 + 主题加载器（getDefaultTheme/loadThemeFromJSON）
 *
 * API 兼容：从此入口可导入原有全部 API，如
 *   import { resolveTheme, DARK_THEME, ThemeDefinition } from "@codepilot/ui/theme"
 */

export * from './schema';
export * from './resolve';
export * from './loader';
export type { ThemeMode } from '../types';
