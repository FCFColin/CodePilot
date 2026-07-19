// components.test.ts - Phase 4 TUI 组件层单测
// 对应 packages/tui/src/components/ + store.ts + keymap.ts + render.ts
// 设计原则:
// - 不依赖真实 TTY (测试可在 CI 无 TTY 环境运行)
// - 不渲染到终端 (用内存 controller / signal 验证)
// - 验证架构骨架: 28 层 Provider 嵌套 + signal 状态 + keymap 命令 + Renderable 配置

import { describe, it, expect } from "bun:test"
import {
  createTuiState,
  createThemeState,
  createRouteState,
  createKvState,
  createExitState,
  createDialogState,
  createToastState,
  createLocalState,
  createTerminalDimensions,
  type Route,
  type ThemeMode,
} from "../store"
import {
  createKeymapState,
  PALETTE_COMMANDS,
  INPUT_COMMANDS,
  COMMAND_PALETTE_COMMAND,
  useCommandSlashes,
  getCommandCount,
  filterByNamespace,
  findBySlashName,
  LEADER_TOKEN,
  CODEPILOT_BASE_MODE,
  type Command,
} from "../keymap"
import {
  FfiRendererUnavailable,
  DEFAULT_RENDER_CONFIG,
  makeMemoryRenderer,
  requireFfiRenderer,
  type TuiRenderConfig,
} from "../render"
import {
  PROVIDER_COUNT,
  PROVIDER_NAMES,
  countVisiblePaletteCommands,
  fuzzyMatch,
  fuzzyScore,
  getTotalCommandCount,
  formatArgs,
  createMessageListController,
  createInputBarController,
  createStatusBarController,
  createToolCallController,
  SPINNER_FRAMES,
  SPINNER_INTERVAL_MS,
  createSpinnerController,
  DIFF_MAX_LINES,
  createDiffViewerController,
  parseMarkdown,
  parseInline,
  HEADER_MAX_WIDTH,
  createHeaderBarController,
  DEFAULT_CONFIRM_OPTIONS,
  createConfirmDialogController,
  TOAST_DEFAULT_TTL_MS,
  TOAST_MAX_VISIBLE,
  TOAST_VARIANT_COLOR,
  TOAST_VARIANT_ICON,
  createToastController,
  SESSION_TITLE_MAX_LENGTH,
  SESSION_LIST_MAX_VISIBLE,
  createSessionListController,
} from "../components"
import { Effect } from "effect"

describe("流式输出节流 (SSE 16ms + batch)", () => {
  it("CHAT_STREAM_THROTTLE_MS = 16", async () => {
    const { CHAT_STREAM_THROTTLE_MS } = await import("../components/ChatPanel")
    expect(CHAT_STREAM_THROTTLE_MS).toBe(16)
  })
})

// ---------------------------------------------------------------------------
// components/Spinner.tsx 测试
// ---------------------------------------------------------------------------

describe("components/Spinner.tsx - 加载指示器", () => {
  it("SPINNER_FRAMES 包含 10 帧 braille 字符", () => {
    expect(SPINNER_FRAMES.length).toBe(10)
    expect(SPINNER_FRAMES[0]).toBe("⠋")
    expect(SPINNER_FRAMES[9]).toBe("⠏")
  })

  it("SPINNER_INTERVAL_MS = 80", () => {
    expect(SPINNER_INTERVAL_MS).toBe(80)
  })

  it("createSpinnerController 初始 frame=0", () => {
    const c = createSpinnerController()
    expect(c.frame()).toBe(0)
    expect(c.currentChar()).toBe("⠋")
  })

  it("tick 推进帧索引并循环", () => {
    const c = createSpinnerController()
    c.tick()
    expect(c.frame()).toBe(1)
    expect(c.currentChar()).toBe("⠙")
    for (let i = 0; i < 9; i++) c.tick()
    expect(c.frame()).toBe(0) // 循环回 0
  })

  it("reset 重置到 0", () => {
    const c = createSpinnerController()
    c.tick()
    c.tick()
    c.reset()
    expect(c.frame()).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// components/DiffViewer.tsx 测试
// ---------------------------------------------------------------------------

describe("components/DiffViewer.tsx - Diff 展示", () => {
  it("DIFF_MAX_LINES = 50 (与 ui-data 一致)", () => {
    expect(DIFF_MAX_LINES).toBe(50)
  })

  it("createDiffViewerController 相同文本无 diff", () => {
    const c = createDiffViewerController("hello", "hello")
    expect(c.hasDiff).toBe(false)
    expect(c.lineCount).toBe(0)
  })

  it("createDiffViewerController 不同文本生成 diff", () => {
    const c = createDiffViewerController("old", "new")
    expect(c.hasDiff).toBe(true)
    expect(c.lineCount).toBeGreaterThan(0)
  })

  it("createDiffViewerController 包含 fileHeader (--- / +++)", () => {
    const c = createDiffViewerController("a", "b")
    const types = [c.typeAt(0), c.typeAt(1)]
    expect(types).toContain("fileHeader")
  })

  it("createDiffViewerController 包含 hunk (@@)", () => {
    const c = createDiffViewerController("a", "b")
    const hasHunk = Array.from({ length: c.lineCount }, (_, i) => c.typeAt(i)).includes("hunk")
    expect(hasHunk).toBe(true)
  })

  it("createDiffViewerController 包含 added/removed 行", () => {
    const c = createDiffViewerController("old", "new")
    const types = Array.from({ length: c.lineCount }, (_, i) => c.typeAt(i))
    expect(types).toContain("removed")
    expect(types).toContain("added")
  })
})

// ---------------------------------------------------------------------------
// components/MarkdownRenderer.tsx 测试
// ---------------------------------------------------------------------------

describe("components/MarkdownRenderer.tsx - Markdown 渲染", () => {
  it("parseMarkdown 解析一级标题", () => {
    const tokens = parseMarkdown("# Hello World")
    expect(tokens[0]!.type).toBe("heading1")
    expect(tokens[0]!.text).toBe("Hello World")
  })

  it("parseMarkdown 解析六级标题", () => {
    const tokens = parseMarkdown("###### Deep Heading")
    expect(tokens[0]!.type).toBe("heading6")
    expect(tokens[0]!.text).toBe("Deep Heading")
  })

  it("parseMarkdown 解析代码块 (含 lang)", () => {
    const md = "```ts\nconst x = 1\n```"
    const tokens = parseMarkdown(md)
    expect(tokens[0]!.type).toBe("codeBlock")
    expect(tokens[0]!.text).toBe("const x = 1")
    expect(tokens[0]!.lang).toBe("ts")
  })

  it("parseMarkdown 解析无序列表", () => {
    const md = "- item 1\n- item 2\n- item 3"
    const tokens = parseMarkdown(md)
    expect(tokens[0]!.type).toBe("unorderedList")
    expect(tokens[0]!.items).toEqual(["item 1", "item 2", "item 3"])
  })

  it("parseMarkdown 解析有序列表", () => {
    const md = "1. first\n2. second"
    const tokens = parseMarkdown(md)
    expect(tokens[0]!.type).toBe("orderedList")
    expect(tokens[0]!.items).toEqual(["first", "second"])
  })

  it("parseMarkdown 解析引用", () => {
    const md = "> quoted text"
    const tokens = parseMarkdown(md)
    expect(tokens[0]!.type).toBe("blockquote")
    expect(tokens[0]!.text).toBe("quoted text")
  })

  it("parseMarkdown 解析水平分割线", () => {
    const tokens = parseMarkdown("---")
    expect(tokens[0]!.type).toBe("hr")
  })

  it("parseMarkdown 段落 (默认)", () => {
    const tokens = parseMarkdown("just plain text")
    expect(tokens[0]!.type).toBe("paragraph")
    expect(tokens[0]!.text).toBe("just plain text")
  })

  it("parseMarkdown 空行识别", () => {
    const tokens = parseMarkdown("text\n\nmore")
    expect(tokens[1]!.type).toBe("blankLine")
  })

  it("parseInline 行内代码", () => {
    const segs = parseInline("use `console.log` to debug")
    expect(segs.length).toBe(3)
    expect(segs[1]!.code).toBe(true)
    expect(segs[1]!.text).toBe("console.log")
  })

  it("parseInline 粗体", () => {
    const segs = parseInline("this is **bold** text")
    expect(segs[1]!.bold).toBe(true)
    expect(segs[1]!.text).toBe("bold")
  })

  it("parseInline 斜体", () => {
    const segs = parseInline("this is *italic* text")
    expect(segs[1]!.italic).toBe(true)
    expect(segs[1]!.text).toBe("italic")
  })

  it("parseInline 链接", () => {
    const segs = parseInline("see [docs](https://example.com) for info")
    expect(segs[1]!.link).toBe("https://example.com")
    expect(segs[1]!.text).toBe("docs")
  })

  it("parseInline 纯文本无格式", () => {
    const segs = parseInline("just plain text")
    expect(segs.length).toBe(1)
    expect(segs[0]!.text).toBe("just plain text")
    expect(segs[0]!.bold).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// components/HeaderBar.tsx 测试 (Phase 3 T3.1 MVP)
// ---------------------------------------------------------------------------

describe("components/HeaderBar.tsx - 顶部标题栏", () => {
  it("HEADER_MAX_WIDTH = 80", () => {
    expect(HEADER_MAX_WIDTH).toBe(80)
  })

  it("createHeaderBarController.formatWorkspace 提取末段路径", () => {
    const c = createHeaderBarController()
    expect(c.formatWorkspace("/home/user/my-project")).toBe("my-project")
    expect(c.formatWorkspace("C:\\Users\\test\\workspace")).toBe("workspace")
    expect(c.formatWorkspace("/")).toBe("/")
    expect(c.formatWorkspace("")).toBe("")
  })

  it("createHeaderBarController.formatRouteTag home 返回空字符串", () => {
    const c = createHeaderBarController()
    expect(c.formatRouteTag({ type: "home" })).toBe("")
  })

  it("createHeaderBarController.formatRouteTag session 截断到 6 字符", () => {
    const c = createHeaderBarController()
    expect(c.formatRouteTag({ type: "session", sessionID: "abcdef1234567890" })).toBe(" #abcdef")
  })

  it("createHeaderBarController.formatRouteTag plugin", () => {
    const c = createHeaderBarController()
    expect(c.formatRouteTag({ type: "plugin", id: "my-plugin" })).toBe(" my-plugin")
  })

  it("createHeaderBarController.truncate 超长截断带省略号", () => {
    const c = createHeaderBarController()
    const long = "a".repeat(100)
    const result = c.truncate(long, 80)
    expect(result.length).toBe(80)
    expect(result.endsWith("...")).toBe(true)
  })

  it("createHeaderBarController.truncate 短文本原样返回", () => {
    const c = createHeaderBarController()
    expect(c.truncate("short")).toBe("short")
  })
})

// ---------------------------------------------------------------------------
// components/ConfirmDialog.tsx 测试
// ---------------------------------------------------------------------------

