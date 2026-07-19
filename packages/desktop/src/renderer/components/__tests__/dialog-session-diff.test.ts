// dialog-session-diff.test.ts — P5-5 会话差异对比纯逻辑测试
//
// 覆盖:
//   - formatMessagesForDiff: 角色标签 + seq + 截断 + 空内容 + 多行 + 空列表
//   - 集成场景: formatMessagesForDiff + generateUnifiedDiff → 消息级别 diff (验收标准)
//
// 注: 仅测试纯函数 (从 dialog-utils.ts 导入) + generateUnifiedDiff (从
// @codepilot/shared 导入, 纯逻辑无 SolidJS 依赖)。
// 不渲染组件 — @kobalte/core 在 bun test 无 DOM 环境下加载会触发 client-only API,
// 故 .tsx 中的纯逻辑已拆分至 dialog-utils.ts (遵循 dialog-fork-revert.test.ts 既有约定)。

import { describe, it, expect } from "bun:test"
import { formatMessagesForDiff, type DiffMessage } from "../dialog-utils"
import { generateUnifiedDiff } from "@codepilot/shared"

// ─── 测试数据 ──────────────────────────────────────────────────────────

function makeMsg(overrides: Partial<DiffMessage> & { id: string }): DiffMessage {
  return {
    role: "user",
    content: "测试消息",
    seq: 1,
    createdAt: 1700000000000,
    ...overrides,
  }
}

const LONG_TEXT = "这是一段非常长的消息内容用于测试截断".repeat(20)

// ─── formatMessagesForDiff ────────────────────────────────────────────

describe("P5-5 formatMessagesForDiff 消息格式化", () => {
  it("每条消息一行, 含 seq + 角色标签 + 内容", () => {
    const msgs: DiffMessage[] = [
      makeMsg({ id: "1", role: "user", content: "你好", seq: 1 }),
      makeMsg({ id: "2", role: "assistant", content: "回复", seq: 2 }),
    ]
    const text = formatMessagesForDiff(msgs)
    const lines = text.split("\n")
    expect(lines).toHaveLength(2)
    expect(lines[0]).toBe("#1 [用户] 你好")
    expect(lines[1]).toBe("#2 [助手] 回复")
  })

  it("user 角色映射为 [用户]", () => {
    const text = formatMessagesForDiff([makeMsg({ id: "1", role: "user", content: "x", seq: 1 })])
    expect(text).toBe("#1 [用户] x")
  })

  it("assistant 角色映射为 [助手]", () => {
    const text = formatMessagesForDiff([makeMsg({ id: "1", role: "assistant", content: "x", seq: 1 })])
    expect(text).toBe("#1 [助手] x")
  })

  it("system 角色映射为 [系统]", () => {
    const text = formatMessagesForDiff([makeMsg({ id: "1", role: "system", content: "x", seq: 1 })])
    expect(text).toBe("#1 [系统] x")
  })

  it("tool 角色映射为 [工具] (diff 不过滤 tool 角色)", () => {
    const text = formatMessagesForDiff([makeMsg({ id: "1", role: "tool", content: "结果", seq: 3 })])
    expect(text).toBe("#3 [工具] 结果")
  })

  it("超过 100 字符截断并追加 …", () => {
    const text = formatMessagesForDiff([makeMsg({ id: "1", content: LONG_TEXT, seq: 1 })])
    const line = text.split("\n")[0]!
    expect(line.length).toBeLessThan(LONG_TEXT.length + 20)
    expect(line.endsWith("…")).toBe(true)
    expect(line.startsWith("#1 [用户] ")).toBe(true)
  })

  it("空内容显示 (空消息)", () => {
    const text = formatMessagesForDiff([makeMsg({ id: "1", content: "", seq: 1 })])
    expect(text).toBe("#1 [用户] (空消息)")
  })

  it("空列表返回空字符串", () => {
    expect(formatMessagesForDiff([])).toBe("")
  })

  it("单条消息不包含换行", () => {
    const text = formatMessagesForDiff([makeMsg({ id: "1", content: "x", seq: 1 })])
    expect(text.includes("\n")).toBe(false)
  })

  it("seq 用于定位变更位置 (不重排)", () => {
    const msgs: DiffMessage[] = [
      makeMsg({ id: "1", role: "user", content: "A", seq: 5 }),
      makeMsg({ id: "2", role: "assistant", content: "B", seq: 10 }),
    ]
    const lines = formatMessagesForDiff(msgs).split("\n")
    expect(lines[0]).toBe("#5 [用户] A")
    expect(lines[1]).toBe("#10 [助手] B")
  })
})

// ─── 集成: 消息级别 diff (验收标准) ───────────────────────────────────

describe("P5-5 验收: 两个会话消息级别 diff", () => {
  it("两会话完全相同 → 无差异 (generateUnifiedDiff 返回空数组)", () => {
    const a: DiffMessage[] = [
      makeMsg({ id: "1", role: "user", content: "你好", seq: 1 }),
      makeMsg({ id: "2", role: "assistant", content: "回复", seq: 2 }),
    ]
    const b: DiffMessage[] = [
      makeMsg({ id: "1", role: "user", content: "你好", seq: 1 }),
      makeMsg({ id: "2", role: "assistant", content: "回复", seq: 2 }),
    ]
    const diff = generateUnifiedDiff(
      formatMessagesForDiff(a),
      formatMessagesForDiff(b),
    )
    expect(diff).toEqual([])
  })

  it("B 比 A 多一条消息 → diff 含 added 行", () => {
    const a: DiffMessage[] = [
      makeMsg({ id: "1", role: "user", content: "你好", seq: 1 }),
    ]
    const b: DiffMessage[] = [
      makeMsg({ id: "1", role: "user", content: "你好", seq: 1 }),
      makeMsg({ id: "2", role: "assistant", content: "回复", seq: 2 }),
    ]
    const diff = generateUnifiedDiff(
      formatMessagesForDiff(a),
      formatMessagesForDiff(b),
    )
    expect(diff.length).toBeGreaterThan(0)
    // 存在 added 行 (以 "+" 开头, 非 "+++")
    expect(diff.some((l) => l.startsWith("+") && !l.startsWith("+++"))).toBe(true)
    // 不存在 removed 行
    expect(diff.some((l) => l.startsWith("-") && !l.startsWith("---"))).toBe(false)
    // added 行包含新消息内容
    expect(diff.some((l) => l.includes("[助手] 回复"))).toBe(true)
  })

  it("B 比 A 少一条消息 → diff 含 removed 行", () => {
    const a: DiffMessage[] = [
      makeMsg({ id: "1", role: "user", content: "你好", seq: 1 }),
      makeMsg({ id: "2", role: "assistant", content: "回复", seq: 2 }),
    ]
    const b: DiffMessage[] = [
      makeMsg({ id: "1", role: "user", content: "你好", seq: 1 }),
    ]
    const diff = generateUnifiedDiff(
      formatMessagesForDiff(a),
      formatMessagesForDiff(b),
    )
    expect(diff.length).toBeGreaterThan(0)
    expect(diff.some((l) => l.startsWith("-") && !l.startsWith("---"))).toBe(true)
    expect(diff.some((l) => l.includes("[助手] 回复"))).toBe(true)
  })

  it("消息内容修改 → diff 同时含 added 和 removed 行", () => {
    const a: DiffMessage[] = [
      makeMsg({ id: "1", role: "user", content: "原问题", seq: 1 }),
    ]
    const b: DiffMessage[] = [
      makeMsg({ id: "1", role: "user", content: "新问题", seq: 1 }),
    ]
    const diff = generateUnifiedDiff(
      formatMessagesForDiff(a),
      formatMessagesForDiff(b),
    )
    expect(diff.length).toBeGreaterThan(0)
    expect(diff.some((l) => l.startsWith("+") && !l.startsWith("+++"))).toBe(true)
    expect(diff.some((l) => l.startsWith("-") && !l.startsWith("---"))).toBe(true)
    expect(diff.some((l) => l.includes("原问题"))).toBe(true)
    expect(diff.some((l) => l.includes("新问题"))).toBe(true)
  })

  it("角色变化可被识别", () => {
    const a: DiffMessage[] = [
      makeMsg({ id: "1", role: "user", content: "消息", seq: 1 }),
    ]
    const b: DiffMessage[] = [
      makeMsg({ id: "1", role: "assistant", content: "消息", seq: 1 }),
    ]
    const diff = generateUnifiedDiff(
      formatMessagesForDiff(a),
      formatMessagesForDiff(b),
    )
    expect(diff.length).toBeGreaterThan(0)
    expect(diff.some((l) => l.includes("[用户]"))).toBe(true)
    expect(diff.some((l) => l.includes("[助手]"))).toBe(true)
  })

  it("diff 含文件头 (--- old / +++ new)", () => {
    const a: DiffMessage[] = [makeMsg({ id: "1", content: "A", seq: 1 })]
    const b: DiffMessage[] = [makeMsg({ id: "1", content: "B", seq: 1 })]
    const diff = generateUnifiedDiff(
      formatMessagesForDiff(a),
      formatMessagesForDiff(b),
    )
    expect(diff[0]).toBe("--- old")
    expect(diff[1]).toBe("+++ new")
  })

  it("diff 含 hunk 头 (@@ ... @@)", () => {
    const a: DiffMessage[] = [makeMsg({ id: "1", content: "A", seq: 1 })]
    const b: DiffMessage[] = [makeMsg({ id: "1", content: "B", seq: 1 })]
    const diff = generateUnifiedDiff(
      formatMessagesForDiff(a),
      formatMessagesForDiff(b),
    )
    expect(diff.some((l) => l.startsWith("@@"))).toBe(true)
  })

  it("两个空会话 → 无差异", () => {
    const diff = generateUnifiedDiff(
      formatMessagesForDiff([]),
      formatMessagesForDiff([]),
    )
    expect(diff).toEqual([])
  })

  it("A 空 B 非空 → 全部为 added", () => {
    const b: DiffMessage[] = [
      makeMsg({ id: "1", role: "user", content: "你好", seq: 1 }),
      makeMsg({ id: "2", role: "assistant", content: "回复", seq: 2 }),
    ]
    const diff = generateUnifiedDiff(
      formatMessagesForDiff([]),
      formatMessagesForDiff(b),
    )
    expect(diff.length).toBeGreaterThan(0)
    // 两条消息均为 added
    const addedLines = diff.filter((l) => l.startsWith("+") && !l.startsWith("+++"))
    expect(addedLines.length).toBe(2)
  })

  it("tool 消息参与 diff (不被过滤)", () => {
    const a: DiffMessage[] = [
      makeMsg({ id: "1", role: "user", content: "请求", seq: 1 }),
      makeMsg({ id: "2", role: "tool", content: "工具结果A", seq: 2 }),
    ]
    const b: DiffMessage[] = [
      makeMsg({ id: "1", role: "user", content: "请求", seq: 1 }),
      makeMsg({ id: "2", role: "tool", content: "工具结果B", seq: 2 }),
    ]
    const diff = generateUnifiedDiff(
      formatMessagesForDiff(a),
      formatMessagesForDiff(b),
    )
    expect(diff.length).toBeGreaterThan(0)
    expect(diff.some((l) => l.includes("[工具] 工具结果A"))).toBe(true)
    expect(diff.some((l) => l.includes("[工具] 工具结果B"))).toBe(true)
  })
})
