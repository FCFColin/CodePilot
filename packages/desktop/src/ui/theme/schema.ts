/**
 * 主题 Schema 类型定义（对齐 OpenCode ui/src/theme/schema.ts）。
 *
 * 定义主题的颜色、字体、圆角等结构化字段，供 resolve.ts 解析器和 loader.ts 加载器使用。
 */

import type { ThemeMode } from '../types';

/** 主题颜色定义。 */
export interface ThemeColors {
  readonly background: string;
  readonly surface: string;
  readonly hover: string;
  readonly foreground: string;
  readonly foregroundMuted: string;
  readonly foregroundSubtle: string;
  readonly border: string;
  readonly borderStrong: string;
  readonly accent: string;
  readonly accentForeground: string;
  readonly destructive: string;
  readonly destructiveForeground: string;
  readonly success: string;
  readonly warning: string;
}

/** 主题字体定义。 */
export interface ThemeFonts {
  readonly mono: string;
  readonly sans: string;
}

/** 主题圆角定义。 */
export interface ThemeRadius {
  readonly sm: string;
  readonly md: string;
  readonly lg: string;
}

/** 完整主题定义。 */
export interface ThemeDefinition {
  readonly name: string;
  /** 人类可读的显示名称（UI 展示用），缺省时回退到 name。 */
  readonly displayName?: string;
  readonly mode: ThemeMode;
  readonly colors: ThemeColors;
  readonly fonts: ThemeFonts;
  readonly radius: ThemeRadius;
}
