/**
 * 主题解析器（对齐 OpenCode ui/src/theme/css-variables.ts）。
 *
 * 将 ThemeDefinition 转换为 CSS 自定义属性键值对，
 * 供 DOM 渲染端注入到 :root 或容器元素上。
 */

import type { ThemeDefinition } from './schema';

/** 主题 CSS 变量名。 */
export const THEME_CSS_VARS = {
  backgroundBase: '--background-base',
  backgroundSurface: '--background-surface',
  backgroundHover: '--background-hover',
  foregroundBase: '--foreground-base',
  foregroundMuted: '--foreground-muted',
  foregroundSubtle: '--foreground-subtle',
  borderBase: '--border-base',
  borderStrong: '--border-strong',
  accentBase: '--accent-base',
  accentForeground: '--accent-foreground',
  destructiveBase: '--destructive-base',
  destructiveForeground: '--destructive-foreground',
  successBase: '--success-base',
  warningBase: '--warning-base',
  fontFamilyMono: '--font-family-mono',
  fontFamilySans: '--font-family-sans',
  radiusSm: '--radius-sm',
  radiusMd: '--radius-md',
  radiusLg: '--radius-lg',
} as const;

/** 将 ThemeDefinition 解析为 CSS 变量键值对。 */
export function resolveTheme(theme: ThemeDefinition): Record<string, string> {
  return {
    [THEME_CSS_VARS.backgroundBase]: theme.colors.background,
    [THEME_CSS_VARS.backgroundSurface]: theme.colors.surface,
    [THEME_CSS_VARS.backgroundHover]: theme.colors.hover,
    [THEME_CSS_VARS.foregroundBase]: theme.colors.foreground,
    [THEME_CSS_VARS.foregroundMuted]: theme.colors.foregroundMuted,
    [THEME_CSS_VARS.foregroundSubtle]: theme.colors.foregroundSubtle,
    [THEME_CSS_VARS.borderBase]: theme.colors.border,
    [THEME_CSS_VARS.borderStrong]: theme.colors.borderStrong,
    [THEME_CSS_VARS.accentBase]: theme.colors.accent,
    [THEME_CSS_VARS.accentForeground]: theme.colors.accentForeground,
    [THEME_CSS_VARS.destructiveBase]: theme.colors.destructive,
    [THEME_CSS_VARS.destructiveForeground]: theme.colors.destructiveForeground,
    [THEME_CSS_VARS.successBase]: theme.colors.success,
    [THEME_CSS_VARS.warningBase]: theme.colors.warning,
    [THEME_CSS_VARS.fontFamilyMono]: theme.fonts.mono,
    [THEME_CSS_VARS.fontFamilySans]: theme.fonts.sans,
    [THEME_CSS_VARS.radiusSm]: theme.radius.sm,
    [THEME_CSS_VARS.radiusMd]: theme.radius.md,
    [THEME_CSS_VARS.radiusLg]: theme.radius.lg,
  };
}
