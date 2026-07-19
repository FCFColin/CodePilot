// themes.test.ts — 内置 JSON 主题注册表与加载器测试 (P3-3)
//
// 覆盖:
//   - loadBuiltinThemes 返回 36+ 主题且结构完整有效
//   - 全部主题 name 唯一、displayName 存在、mode 合法、colors 14 字段为 hex
//   - getThemeByName 命中/未命中
//   - loadThemeFromObject 校验 + 补齐 fonts/radius + 无效抛错
//   - parseThemeJSON 合法/非法 JSON / 非法结构
//   - isValidThemeDefinition 真假判定

import { describe, it, expect } from "bun:test"
import {
  loadBuiltinThemes,
  getThemeByName,
  loadThemeFromObject,
  parseThemeJSON,
  isValidThemeDefinition,
  DARK_THEME,
  type ThemeDefinition,
} from "../index"

const HEX_RE = /^#[0-9a-fA-F]{6}$/
const COLOR_KEYS = [
  "background",
  "surface",
  "hover",
  "foreground",
  "foregroundMuted",
  "foregroundSubtle",
  "border",
  "borderStrong",
  "accent",
  "accentForeground",
  "destructive",
  "destructiveForeground",
  "success",
  "warning",
] as const

// ---------------------------------------------------------------------------
// loadBuiltinThemes
// ---------------------------------------------------------------------------

describe("loadBuiltinThemes", () => {
  const themes = loadBuiltinThemes()

  it("返回至少 36 个主题", () => {
    expect(themes.length).toBeGreaterThanOrEqual(36)
  })

  it("每个主题结构完整有效", () => {
    for (const t of themes) {
      expect(typeof t.name).toBe("string")
      expect(t.name.length).toBeGreaterThan(0)
      expect(t.mode === "dark" || t.mode === "light").toBe(true)
      expect(typeof t.displayName).toBe("string")
      expect(t.displayName!.length).toBeGreaterThan(0)
      for (const k of COLOR_KEYS) {
        expect(typeof t.colors[k]).toBe("string")
        expect(HEX_RE.test(t.colors[k])).toBe(true)
      }
      expect(typeof t.fonts.mono).toBe("string")
      expect(typeof t.fonts.sans).toBe("string")
      expect(typeof t.radius.sm).toBe("string")
      expect(typeof t.radius.md).toBe("string")
      expect(typeof t.radius.lg).toBe("string")
    }
  })

  it("所有主题 name 唯一", () => {
    const names = themes.map((t) => t.name)
    expect(new Set(names).size).toBe(names.length)
  })

  it("包含关键系列主题", () => {
    const names = new Set(themes.map((t) => t.name))
    for (const required of [
      "catppuccin-latte",
      "catppuccin-frappe",
      "catppuccin-macchiato",
      "catppuccin-mocha",
      "dracula",
      "dracula-soft",
      "nord",
      "nord-light",
      "monokai",
      "monokai-pro",
      "solarized-light",
      "solarized-dark",
      "one-dark",
      "one-light",
      "github-dark",
      "github-light",
      "tokyo-night",
      "tokyo-night-storm",
      "rose-pine",
      "rose-pine-moon",
      "rose-pine-dawn",
      "gruvbox-dark",
      "gruvbox-light",
      "aura",
      "aura-soft",
      "kanagawa",
      "everforest-dark",
      "everforest-light",
      "night-owl",
      "day-owl",
      "ayu-dark",
      "ayu-light",
      "ayu-mirage",
      "vegas",
      "golden",
      "midnight",
    ]) {
      expect(names.has(required)).toBe(true)
    }
  })

  it("返回副本, 不影响注册表", () => {
    const a = loadBuiltinThemes()
    const b = loadBuiltinThemes()
    expect(a.length).toBe(b.length)
    expect(a).not.toBe(b)
  })
})

// ---------------------------------------------------------------------------
// getThemeByName
// ---------------------------------------------------------------------------

describe("getThemeByName", () => {
  it("命中已知主题", () => {
    const t = getThemeByName("catppuccin-mocha")
    expect(t).toBeDefined()
    expect(t!.name).toBe("catppuccin-mocha")
    expect(t!.mode).toBe("dark")
    expect(t!.colors.background).toBe("#1e1e2e")
  })

  it("命中内置 dark/light 默认主题", () => {
    expect(getThemeByName("dark")?.name).toBe("dark")
  })

  it("未知名称返回 undefined", () => {
    expect(getThemeByName("does-not-exist")).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// loadThemeFromObject
// ---------------------------------------------------------------------------

describe("loadThemeFromObject", () => {
  const valid: ThemeDefinition = {
    name: "my-custom",
    displayName: "My Custom",
    mode: "dark",
    colors: {
      background: "#000000",
      surface: "#111111",
      hover: "#222222",
      foreground: "#eeeeee",
      foregroundMuted: "#aaaaaa",
      foregroundSubtle: "#666666",
      border: "#333333",
      borderStrong: "#444444",
      accent: "#ff00ff",
      accentForeground: "#000000",
      destructive: "#ff0000",
      destructiveForeground: "#ffffff",
      success: "#00ff00",
      warning: "#ffff00",
    },
    fonts: {
      mono: "monospace",
      sans: "sans-serif",
    },
    radius: { sm: "2px", md: "4px", lg: "8px" },
  }

  it("合法对象返回 normalize 后的主题", () => {
    const t = loadThemeFromObject(valid)
    expect(t.name).toBe("my-custom")
    expect(t.displayName).toBe("My Custom")
    expect(t.fonts.mono).toBe("monospace")
    expect(t.radius.lg).toBe("8px")
  })

  it("缺省 fonts/radius 时用默认主题补齐", () => {
    const { fonts: _f, radius: _r, ...withoutOptional } = valid
    void _f
    void _r
    const t = loadThemeFromObject(withoutOptional)
    expect(t.fonts).toEqual(DARK_THEME.fonts)
    expect(t.radius).toEqual(DARK_THEME.radius)
    expect(t.colors.accent).toBe("#ff00ff")
  })

  it("缺少 colors 字段抛错", () => {
    expect(() => loadThemeFromObject({ name: "x", mode: "dark" })).toThrow()
  })

  it("mode 非法抛错", () => {
    expect(() =>
      loadThemeFromObject({ ...valid, mode: "purple" as never }),
    ).toThrow()
  })

  it("name 为空抛错", () => {
    expect(() => loadThemeFromObject({ ...valid, name: "" })).toThrow()
  })

  it("colors 缺少字段抛错", () => {
    const bad = { ...valid, colors: { ...valid.colors, accent: undefined } }
    expect(() => loadThemeFromObject(bad)).toThrow()
  })

  it("非对象抛错", () => {
    expect(() => loadThemeFromObject(null)).toThrow()
    expect(() => loadThemeFromObject("dark")).toThrow()
    expect(() => loadThemeFromObject(42)).toThrow()
  })
})

// ---------------------------------------------------------------------------
// parseThemeJSON
// ---------------------------------------------------------------------------

describe("parseThemeJSON", () => {
  it("解析合法 JSON 字符串", () => {
    const json = JSON.stringify({
      name: "json-theme",
      mode: "light",
      colors: {
        background: "#ffffff",
        surface: "#f5f5f5",
        hover: "#eeeeee",
        foreground: "#000000",
        foregroundMuted: "#666666",
        foregroundSubtle: "#999999",
        border: "#dddddd",
        borderStrong: "#cccccc",
        accent: "#0000ff",
        accentForeground: "#ffffff",
        destructive: "#ff0000",
        destructiveForeground: "#ffffff",
        success: "#008000",
        warning: "#ffa500",
      },
    })
    const t = parseThemeJSON(json)
    expect(t.name).toBe("json-theme")
    expect(t.mode).toBe("light")
    expect(t.fonts).toEqual(DARK_THEME.fonts)
  })

  it("非法 JSON 语法抛错", () => {
    expect(() => parseThemeJSON("{not valid json")).toThrow(/Invalid theme JSON/)
  })

  it("合法 JSON 但结构无效抛错", () => {
    expect(() => parseThemeJSON(JSON.stringify({ foo: "bar" }))).toThrow()
  })
})

// ---------------------------------------------------------------------------
// isValidThemeDefinition
// ---------------------------------------------------------------------------

describe("isValidThemeDefinition", () => {
  it("对内置主题返回 true", () => {
    for (const t of loadBuiltinThemes()) {
      expect(isValidThemeDefinition(t)).toBe(true)
    }
  })

  it("对 DARK_THEME 返回 true", () => {
    expect(isValidThemeDefinition(DARK_THEME)).toBe(true)
  })

  it("对 null / 基本类型返回 false", () => {
    expect(isValidThemeDefinition(null)).toBe(false)
    expect(isValidThemeDefinition(undefined)).toBe(false)
    expect(isValidThemeDefinition("dark")).toBe(false)
    expect(isValidThemeDefinition(123)).toBe(false)
  })

  it("对缺字段对象返回 false", () => {
    expect(isValidThemeDefinition({ name: "x", mode: "dark" })).toBe(false)
    expect(isValidThemeDefinition({ name: "x", mode: "dark", colors: {} })).toBe(false)
  })
})
