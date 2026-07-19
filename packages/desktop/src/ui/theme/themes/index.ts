/**
 * 内置主题聚合入口 (P3-3)。
 *
 * 通过 resolveJsonModule 静态导入各主题 JSON 文件，聚合成 BUILTIN_THEMES 数组，
 * 供 loader.ts 的 loadBuiltinThemes() / getThemeByName() 使用。
 *
 * 新增内置主题时：放入同名 JSON 文件，并在下方 import + 数组中登记。
 */

import type { ThemeDefinition } from "../schema"

import catppuccinLatte from "./catppuccin-latte.json"
import catppuccinFrappe from "./catppuccin-frappe.json"
import catppuccinMacchiato from "./catppuccin-macchiato.json"
import catppuccinMocha from "./catppuccin-mocha.json"
import dracula from "./dracula.json"
import draculaSoft from "./dracula-soft.json"
import nord from "./nord.json"
import nordLight from "./nord-light.json"
import monokai from "./monokai.json"
import monokaiPro from "./monokai-pro.json"
import solarizedLight from "./solarized-light.json"
import solarizedDark from "./solarized-dark.json"
import oneDark from "./one-dark.json"
import oneLight from "./one-light.json"
import githubDark from "./github-dark.json"
import githubLight from "./github-light.json"
import tokyoNight from "./tokyo-night.json"
import tokyoNightStorm from "./tokyo-night-storm.json"
import rosePine from "./rose-pine.json"
import rosePineMoon from "./rose-pine-moon.json"
import rosePineDawn from "./rose-pine-dawn.json"
import gruvboxDark from "./gruvbox-dark.json"
import gruvboxLight from "./gruvbox-light.json"
import aura from "./aura.json"
import auraSoft from "./aura-soft.json"
import kanagawa from "./kanagawa.json"
import everforestDark from "./everforest-dark.json"
import everforestLight from "./everforest-light.json"
import nightOwl from "./night-owl.json"
import dayOwl from "./day-owl.json"
import ayuDark from "./ayu-dark.json"
import ayuLight from "./ayu-light.json"
import ayuMirage from "./ayu-mirage.json"
import vegas from "./vegas.json"
import golden from "./golden.json"
import midnight from "./midnight.json"

/**
 * 内置主题清单（36 个，按系列分组）。
 *
 * 注：JSON 模块导入推断 mode 为 string，此处用 `as` 断言收窄为 ThemeMode
 * （"dark"|"light"），运行时由 isValidThemeDefinition 兜底校验。
 */
export const BUILTIN_THEMES = [
  // Catppuccin
  catppuccinLatte,
  catppuccinFrappe,
  catppuccinMacchiato,
  catppuccinMocha,
  // Dracula
  dracula,
  draculaSoft,
  // Nord
  nord,
  nordLight,
  // Monokai
  monokai,
  monokaiPro,
  // Solarized
  solarizedLight,
  solarizedDark,
  // One
  oneDark,
  oneLight,
  // GitHub
  githubDark,
  githubLight,
  // Tokyo Night
  tokyoNight,
  tokyoNightStorm,
  // Rosé Pine
  rosePine,
  rosePineMoon,
  rosePineDawn,
  // Gruvbox
  gruvboxDark,
  gruvboxLight,
  // Aura
  aura,
  auraSoft,
  // Kanagawa
  kanagawa,
  // Everforest
  everforestDark,
  everforestLight,
  // Owl
  nightOwl,
  dayOwl,
  // Ayu
  ayuDark,
  ayuLight,
  ayuMirage,
  // Vegas / Golden
  vegas,
  golden,
  // Midnight
  midnight,
] as readonly ThemeDefinition[]
