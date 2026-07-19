// logic.test.ts — generateUnifiedDiff (LCS) 单元测试 (P2-5)
//
// 覆盖场景: 空文件→有内容 / 单行修改 / 多行修改 / 行插入 / 行删除 /
// 无变化 / 大文件差异 / 多 hunk / contextLines 配置 / API 兼容性。
//
// 期望输出基于标准 unified diff 格式 (含 `@@ -a,b +c,d @@` hunk 头),
// removed 行排在 added 行之前, context 行以空格前缀。

import { describe, it, expect } from "bun:test"
import {
  generateUnifiedDiff,
  detectDiffLineType,
  classifyDiffLine,
  DEFAULT_DIFF_MAX_LINES,
  DEFAULT_DIFF_CONTEXT_LINES,
} from "@codepilot/shared"

// ---------------------------------------------------------------------------
// 无变化
// ---------------------------------------------------------------------------

describe("generateUnifiedDiff: 无变化", () => {
  it("完全相同文本返回空数组", () => {
    expect(generateUnifiedDiff("abc", "abc")).toEqual([])
  })

  it("两边均为空字符串返回空数组", () => {
    expect(generateUnifiedDiff("", "")).toEqual([])
  })

  it("多行相同文本返回空数组", () => {
    expect(generateUnifiedDiff("line1\nline2\nline3", "line1\nline2\nline3")).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// 空文件 → 有内容
// ---------------------------------------------------------------------------

describe("generateUnifiedDiff: 空文件 → 有内容", () => {
  it("空字符串 → 多行内容生成 added 行 + 正确 hunk 头", () => {
    // 注: oldText="" 经 split 得到 [""], 故产生 1 个 removed 空行 (与既有行为一致)
    const result = generateUnifiedDiff("", "a\nb\nc")
    expect(result).toEqual([
      "--- old",
      "+++ new",
      "@@ -1,1 +1,3 @@",
      "-",
      "+a",
      "+b",
      "+c",
    ])
  })

  it("包含 fileHeader / hunk / added 类型", () => {
    const result = generateUnifiedDiff("", "hello")
    const types = result.map(detectDiffLineType)
    expect(types).toContain("fileHeader")
    expect(types).toContain("hunk")
    expect(types).toContain("added")
    expect(result).toContain("+hello")
  })
})

// ---------------------------------------------------------------------------
// 单行修改 (验收标准: 修改单行时只显示该行 ± context, 非全文件)
// ---------------------------------------------------------------------------

describe("generateUnifiedDiff: 单行修改", () => {
  it("3 行文件中修改中间行: 全部为 context (3 行 fits)", () => {
    const result = generateUnifiedDiff("a\nb\nc", "a\nB\nc")
    expect(result).toEqual([
      "--- old",
      "+++ new",
      "@@ -1,3 +1,3 @@",
      " a",
      "-b",
      "+B",
      " c",
    ])
  })

  it("10 行文件中修改第 6 行: 仅显示 ±3 context (非全文件)", () => {
    const old = Array.from({ length: 10 }, (_, i) => `L${i}`).join("\n")
    const newText = Array.from({ length: 10 }, (_, i) =>
      i === 5 ? "MODIFIED" : `L${i}`,
    ).join("\n")
    const result = generateUnifiedDiff(old, newText)
    expect(result).toEqual([
      "--- old",
      "+++ new",
      "@@ -3,7 +3,7 @@",
      " L2",
      " L3",
      " L4",
      "-L5",
      "+MODIFIED",
      " L6",
      " L7",
      " L8",
    ])
    // 关键: 文件首尾行 (L0/L1/L9) 不在 diff 中
    expect(result.some((l) => l.includes("L0"))).toBe(false)
    expect(result.some((l) => l.includes("L1"))).toBe(false)
    expect(result.some((l) => l.includes("L9"))).toBe(false)
  })

  it("removed 行排在 added 行之前", () => {
    const result = generateUnifiedDiff("a\nb\nc", "a\nB\nc")
    const body = result.slice(3) // 去掉文件头 + hunk 头
    const removedIdx = body.findIndex((l) => l.startsWith("-"))
    const addedIdx = body.findIndex((l) => l.startsWith("+"))
    expect(removedIdx).toBeLessThan(addedIdx)
    expect(removedIdx).toBeGreaterThanOrEqual(0)
  })
})

// ---------------------------------------------------------------------------
// 多行修改
// ---------------------------------------------------------------------------

describe("generateUnifiedDiff: 多行修改", () => {
  it("连续两行修改: removed 块在 added 块之前", () => {
    const result = generateUnifiedDiff("a\nb\nc\nd", "a\nB\nC\nd")
    expect(result).toEqual([
      "--- old",
      "+++ new",
      "@@ -1,4 +1,4 @@",
      " a",
      "-b",
      "-c",
      "+B",
      "+C",
      " d",
    ])
  })
})

// ---------------------------------------------------------------------------
// 行插入
// ---------------------------------------------------------------------------

describe("generateUnifiedDiff: 行插入", () => {
  it("在 a/b 之间插入 X: hunk 头 +1,4 (newLen 多 1)", () => {
    const result = generateUnifiedDiff("a\nb\nc", "a\nX\nb\nc")
    expect(result).toEqual([
      "--- old",
      "+++ new",
      "@@ -1,3 +1,4 @@",
      " a",
      "+X",
      " b",
      " c",
    ])
  })
})

// ---------------------------------------------------------------------------
// 行删除
// ---------------------------------------------------------------------------

describe("generateUnifiedDiff: 行删除", () => {
  it("删除中间行 b: hunk 头 +1,2 (newLen 少 1)", () => {
    const result = generateUnifiedDiff("a\nb\nc", "a\nc")
    expect(result).toEqual([
      "--- old",
      "+++ new",
      "@@ -1,3 +1,2 @@",
      " a",
      "-b",
      " c",
    ])
  })
})

// ---------------------------------------------------------------------------
// 多 hunk (两处变更相距 > 2*contextLines → 拆分为两个 hunk)
// ---------------------------------------------------------------------------

describe("generateUnifiedDiff: 多 hunk", () => {
  it("13 行文件两处远距离变更 → 两个 hunk", () => {
    const old = Array.from({ length: 13 }, (_, i) => `L${i}`).join("\n")
    const newText = Array.from({ length: 13 }, (_, i) =>
      i === 1 ? "M1" : i === 11 ? "M11" : `L${i}`,
    ).join("\n")
    const result = generateUnifiedDiff(old, newText)
    expect(result).toEqual([
      "--- old",
      "+++ new",
      "@@ -1,5 +1,5 @@",
      " L0",
      "-L1",
      "+M1",
      " L2",
      " L3",
      " L4",
      "@@ -9,5 +9,5 @@",
      " L8",
      " L9",
      " L10",
      "-L11",
      "+M11",
      " L12",
    ])
    // 两个 hunk 头
    const hunkHeaders = result.filter((l) => l.startsWith("@@"))
    expect(hunkHeaders.length).toBe(2)
  })

  it("两处相邻变更 (gap <= 2*contextLines) 合并为单 hunk", () => {
    // 第 2 行和第 5 行变更, 中间 2 行 context (gap=2 <= 6) → 合并
    const old = "L0\nL1\nL2\nL3\nL4\nL5\nL6\nL7\nL8"
    const newText = "L0\nM1\nL2\nL3\nM4\nL5\nL6\nL7\nL8"
    const result = generateUnifiedDiff(old, newText)
    const hunkHeaders = result.filter((l) => l.startsWith("@@"))
    expect(hunkHeaders.length).toBe(1)
  })
})

// ---------------------------------------------------------------------------
// contextLines 配置
// ---------------------------------------------------------------------------

describe("generateUnifiedDiff: contextLines 配置", () => {
  it("contextLines=0: 仅变更行, 无 context", () => {
    const result = generateUnifiedDiff("a\nb\nc\nd\ne", "a\nb\nX\nd\ne", 0)
    expect(result).toEqual([
      "--- old",
      "+++ new",
      "@@ -3,1 +3,1 @@",
      "-c",
      "+X",
    ])
  })

  it("contextLines=1: 变更行 ±1 context", () => {
    const result = generateUnifiedDiff("a\nb\nc\nd\ne", "a\nb\nX\nd\ne", 1)
    expect(result).toEqual([
      "--- old",
      "+++ new",
      "@@ -2,3 +2,3 @@",
      " b",
      "-c",
      "+X",
      " d",
    ])
  })

  it("contextLines=3 (默认): 2-arg 调用等价于传 3", () => {
    const old = "a\nb\nc\nd\ne"
    const newText = "a\nb\nX\nd\ne"
    expect(generateUnifiedDiff(old, newText)).toEqual(
      generateUnifiedDiff(old, newText, 3),
    )
  })

  it("负数 contextLines 当作 0 处理", () => {
    const result = generateUnifiedDiff("a\nb\nc", "a\nB\nc", -5)
    expect(result).toEqual(generateUnifiedDiff("a\nb\nc", "a\nB\nc", 0))
  })
})

// ---------------------------------------------------------------------------
// 大文件差异
// ---------------------------------------------------------------------------

describe("generateUnifiedDiff: 大文件差异", () => {
  it("200 行文件修改中间一行: 不抛错 + 单 hunk + 仅 ±3 context", () => {
    const old = Array.from({ length: 200 }, (_, i) => `line${i}`).join("\n")
    const newText = Array.from({ length: 200 }, (_, i) =>
      i === 99 ? "MODIFIED" : `line${i}`,
    ).join("\n")
    expect(() => generateUnifiedDiff(old, newText)).not.toThrow()
    const result = generateUnifiedDiff(old, newText)
    // 单 hunk
    const hunkHeaders = result.filter((l) => l.startsWith("@@"))
    expect(hunkHeaders.length).toBe(1)
    // hunk 头: 起始行 97 (line96 为第 97 行, 1-based), 7 行 (3 ctx + rem + add + 3 ctx? 实为 3+1+3=7)
    expect(hunkHeaders[0]).toBe("@@ -97,7 +97,7 @@")
    // body = 8 行 (3 ctx + 1 rem + 1 add + 3 ctx)
    const body = result.slice(3) // 去掉 ---/+++/@@
    expect(body.length).toBe(8)
    // 变更行存在
    expect(result).toContain("-line99")
    expect(result).toContain("+MODIFIED")
    // 文件首尾不在 diff
    expect(result.some((l) => l.includes("line0") && !l.includes("line0") ? false : l.includes("line0"))).toBe(false)
    expect(result.some((l) => l.includes("line199"))).toBe(false)
    // context 边界正确: line95 不在, line96 在
    expect(result.some((l) => l === " line95")).toBe(false)
    expect(result.some((l) => l === " line96")).toBe(true)
    expect(result.some((l) => l === " line102")).toBe(true)
    expect(result.some((l) => l === " line103")).toBe(false)
  })

  it("500 行文件性能: 不抛错", () => {
    const old = Array.from({ length: 500 }, (_, i) => `r${i}`).join("\n")
    const newText = Array.from({ length: 500 }, (_, i) =>
      i === 250 ? "CHANGED" : `r${i}`,
    ).join("\n")
    expect(() => generateUnifiedDiff(old, newText)).not.toThrow()
    expect(generateUnifiedDiff(old, newText).length).toBeGreaterThan(0)
  })
})

// ---------------------------------------------------------------------------
// API 兼容性
// ---------------------------------------------------------------------------

describe("API 兼容性", () => {
  it("DEFAULT_DIFF_MAX_LINES = 50", () => {
    expect(DEFAULT_DIFF_MAX_LINES).toBe(50)
  })

  it("DEFAULT_DIFF_CONTEXT_LINES = 3", () => {
    expect(DEFAULT_DIFF_CONTEXT_LINES).toBe(3)
  })

  it("detectDiffLineType 按 Python 规则分类", () => {
    expect(detectDiffLineType("+++ new")).toBe("fileHeader")
    expect(detectDiffLineType("--- old")).toBe("fileHeader")
    expect(detectDiffLineType("@@ -1,3 +1,3 @@")).toBe("hunk")
    expect(detectDiffLineType("+added")).toBe("added")
    expect(detectDiffLineType("-removed")).toBe("removed")
    expect(detectDiffLineType(" context")).toBe("context")
    expect(detectDiffLineType("")).toBe("context")
  })

  it("classifyDiffLine 返回 {type, text}", () => {
    const dl = classifyDiffLine("+hello")
    expect(dl.type).toBe("added")
    expect(dl.text).toBe("+hello")
  })

  it("generateUnifiedDiff 2-arg 签名可用 (向后兼容)", () => {
    const result = generateUnifiedDiff("old", "new")
    expect(result.length).toBeGreaterThan(0)
    expect(result).toContain("--- old")
    expect(result).toContain("+++ new")
    expect(result.some((l) => l.startsWith("@@"))).toBe(true)
    expect(result).toContain("-old")
    expect(result).toContain("+new")
  })

  it("返回的 hunk 行可被 detectDiffLineType 识别为 hunk", () => {
    const result = generateUnifiedDiff("a\nb", "a\nB")
    const hunkLine = result.find((l) => l.startsWith("@@"))
    expect(hunkLine).toBeDefined()
    expect(detectDiffLineType(hunkLine!)).toBe("hunk")
  })
})