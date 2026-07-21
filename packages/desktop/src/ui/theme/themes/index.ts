/**
 * 内置主题聚合入口 (P3-3)。
 *
 * 通过 resolveJsonModule 静态导入各主题 JSON 文件，聚合成 BUILTIN_THEMES 数组，
 * 供 loader.ts 的 loadBuiltinThemes() / getThemeByName() 使用。
 *
 * 5.5 资产削减：保留 6 个核心 JSON 主题 + loader.ts 中的 dark/light 内置常量 = 8 个核心主题。
 * 新增内置主题时：放入同名 JSON 文件，并在下方 import + 数组中登记。
 */

import type { ThemeDefinition } from '../schema';

import dracula from './dracula.json';
import nord from './nord.json';
import monokai from './monokai.json';
import solarizedDark from './solarized-dark.json';
import oneDark from './one-dark.json';
import gruvboxDark from './gruvbox-dark.json';

/**
 * 内置主题清单（6 个 JSON 主题）。
 *
 * 加上 loader.ts 中的 DARK_THEME / LIGHT_THEME 常量共 8 个核心主题。
 *
 * 注：JSON 模块导入推断 mode 为 string，此处用 `as` 断言收窄为 ThemeMode
 * （"dark"|"light"），运行时由 isValidThemeDefinition 兜底校验。
 */
export const BUILTIN_THEMES = [
  // Dracula
  dracula,
  // Nord
  nord,
  // Monokai
  monokai,
  // Solarized
  solarizedDark,
  // One
  oneDark,
  // Gruvbox
  gruvboxDark,
] as readonly ThemeDefinition[];
