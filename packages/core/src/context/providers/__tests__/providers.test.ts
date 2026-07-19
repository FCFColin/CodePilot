// helpers 单元测试
import { describe, it, expect } from "bun:test"
import { truncateLines, truncateChars, isIgnored, DEFAULT_IGNORE_NAMES } from "../helpers"

describe("providers/helpers", () => {
  it("truncateLines 截断超出行数", () => {
    const text = "line1\nline2\nline3\nline4\nline5"
    const result = truncateLines(text, 3)
    expect(result).toContain("line1")
    expect(result).toContain("line3")
    expect(result).toContain("2 more lines truncated")
    expect(result).not.toContain("line4")
  })

  it("truncateLines 不截断不足行数", () => {
    const text = "line1\nline2"
    expect(truncateLines(text, 5)).toBe(text)
  })

  it("truncateChars 截断超出字符数", () => {
    const text = "abcdefghij"
    const result = truncateChars(text, 5)
    expect(result).toContain("abcde")
    expect(result).toContain("5 chars truncated")
  })

  it("truncateChars 不截断不足字符数", () => {
    expect(truncateChars("abc", 10)).toBe("abc")
  })

  it("isIgnored 识别默认忽略名", () => {
    expect(isIgnored("node_modules")).toBe(true)
    expect(isIgnored(".git")).toBe(true)
    expect(isIgnored("dist")).toBe(true)
    expect(isIgnored("src")).toBe(false)
  })

  it("isIgnored 支持额外忽略集", () => {
    expect(isIgnored("custom", new Set(["custom"]))).toBe(true)
    expect(isIgnored("custom")).toBe(false)
  })

  it("DEFAULT_IGNORE_NAMES 含关键目录", () => {
    expect(DEFAULT_IGNORE_NAMES.has("node_modules")).toBe(true)
    expect(DEFAULT_IGNORE_NAMES.has(".git")).toBe(true)
    expect(DEFAULT_IGNORE_NAMES.has("__pycache__")).toBe(true)
  })
})
