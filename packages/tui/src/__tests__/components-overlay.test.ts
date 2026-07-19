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

describe("components/ConfirmDialog.tsx - 确认对话框", () => {
  it("DEFAULT_CONFIRM_OPTIONS = [Yes, No, Cancel]", () => {
    expect(DEFAULT_CONFIRM_OPTIONS).toEqual(["Yes", "No", "Cancel"])
  })

  it("createConfirmDialogController 初始 selected=0", () => {
    const c = createConfirmDialogController()
    expect(c.selected()).toBe(0)
    expect(c.resolved()).toBeUndefined()
  })

  it("createConfirmDialogController.move 上下移动 (循环)", () => {
    const c = createConfirmDialogController()
    expect(c.selected()).toBe(0)
    c.move(1)
    expect(c.selected()).toBe(1)
    c.move(1)
    expect(c.selected()).toBe(2)
    c.move(1)
    expect(c.selected()).toBe(0) // 循环
    c.move(-1)
    expect(c.selected()).toBe(2) // 反向循环
  })

  it("createConfirmDialogController.confirm 返回对应 choice", () => {
    const c = createConfirmDialogController()
    c.confirm()
    expect(c.resolved()).toBe("yes")
  })

  it("createConfirmDialogController.confirm 选择 No", () => {
    const c = createConfirmDialogController()
    c.move(1) // No
    const choice = c.confirm()
    expect(choice).toBe("no")
    expect(c.resolved()).toBe("no")
  })

  it("createConfirmDialogController.cancel 设置 resolved=cancel", () => {
    const c = createConfirmDialogController()
    const choice = c.cancel()
    expect(choice).toBe("cancel")
    expect(c.resolved()).toBe("cancel")
  })

  it("createConfirmDialogController.move 在 resolved 后无效", () => {
    const c = createConfirmDialogController()
    c.confirm()
    const before = c.selected()
    c.move(1)
    expect(c.selected()).toBe(before)
  })

  it("createConfirmDialogController.reset 清除 resolved", () => {
    const c = createConfirmDialogController()
    c.confirm()
    expect(c.resolved()).toBeDefined()
    c.reset()
    expect(c.resolved()).toBeUndefined()
    expect(c.selected()).toBe(0)
  })

  it("createConfirmDialogController 自定义 options + defaultIndex", () => {
    const c = createConfirmDialogController({ options: ["OK", "Skip"], defaultIndex: 1 })
    expect(c.options).toEqual(["OK", "Skip"])
    expect(c.selected()).toBe(1)
    const choice = c.confirm()
    expect(choice).toBe("no")
  })
})

// ---------------------------------------------------------------------------
// components/Toast.tsx 测试
// ---------------------------------------------------------------------------

describe("components/Toast.tsx - Toast 通知", () => {
  it("TOAST_DEFAULT_TTL_MS = 4000", () => {
    expect(TOAST_DEFAULT_TTL_MS).toBe(4000)
  })

  it("TOAST_MAX_VISIBLE = 5", () => {
    expect(TOAST_MAX_VISIBLE).toBe(5)
  })

  it("TOAST_VARIANT_COLOR 包含 info/success/warn/error", () => {
    expect(TOAST_VARIANT_COLOR.info).toBe("cyan")
    expect(TOAST_VARIANT_COLOR.success).toBe("green")
    expect(TOAST_VARIANT_COLOR.warn).toBe("yellow")
    expect(TOAST_VARIANT_COLOR.error).toBe("red")
  })

  it("TOAST_VARIANT_ICON 包含 4 个前缀符号", () => {
    expect(TOAST_VARIANT_ICON.info).toBe("ℹ")
    expect(TOAST_VARIANT_ICON.success).toBe("✓")
    expect(TOAST_VARIANT_ICON.warn).toBe("⚠")
    expect(TOAST_VARIANT_ICON.error).toBe("✗")
  })

  it("createToastController.scheduleDismiss 在 ttl 后调用 dismiss", async () => {
    const c = createToastController({ ttlMs: 30 })
    let dismissed = false
    c.scheduleDismiss("toast-1", () => {
      dismissed = true
    })
    expect(dismissed).toBe(false)
    await new Promise((r) => setTimeout(r, 50))
    expect(dismissed).toBe(true)
  })

  it("createToastController.cancelDismiss 取消待执行的 dismiss", async () => {
    const c = createToastController({ ttlMs: 30 })
    let dismissed = false
    c.scheduleDismiss("toast-2", () => {
      dismissed = true
    })
    c.cancelDismiss("toast-2")
    await new Promise((r) => setTimeout(r, 50))
    expect(dismissed).toBe(false)
  })

  it("createToastController.cancelAll 清空所有 timer", async () => {
    const c = createToastController({ ttlMs: 30 })
    let n = 0
    c.scheduleDismiss("a", () => {
      n++
    })
    c.scheduleDismiss("b", () => {
      n++
    })
    c.cancelAll()
    await new Promise((r) => setTimeout(r, 50))
    expect(n).toBe(0)
  })

  it("createToastController ttl=0 不调度 dismiss", async () => {
    const c = createToastController({ ttlMs: 0 })
    let dismissed = false
    c.scheduleDismiss("x", () => {
      dismissed = true
    })
    await new Promise((r) => setTimeout(r, 20))
    expect(dismissed).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// components/SessionList.tsx 测试
// ---------------------------------------------------------------------------

describe("components/SessionList.tsx - 会话列表", () => {
  it("SESSION_TITLE_MAX_LENGTH = 60", () => {
    expect(SESSION_TITLE_MAX_LENGTH).toBe(60)
  })

  it("SESSION_LIST_MAX_VISIBLE = 50", () => {
    expect(SESSION_LIST_MAX_VISIBLE).toBe(50)
  })

  it("createSessionListController 初始空列表", () => {
    const c = createSessionListController()
    expect(c.sessions().length).toBe(0)
    expect(c.filtered().length).toBe(0)
    expect(c.selectedId()).toBe("")
    expect(c.query()).toBe("")
  })

  it("createSessionListController.add 添加会话", () => {
    const c = createSessionListController()
    c.add({ id: "abc-123", title: "Test session" })
    expect(c.sessions().length).toBe(1)
    expect(c.sessions()[0]!.id).toBe("abc-123")
  })

  it("createSessionListController.remove 删除会话", () => {
    const c = createSessionListController({
      sessions: [{ id: "a", title: "A" }, { id: "b", title: "B" }],
    })
    expect(c.sessions().length).toBe(2)
    c.remove("a")
    expect(c.sessions().length).toBe(1)
    expect(c.sessions()[0]!.id).toBe("b")
  })

  it("createSessionListController.clear 清空", () => {
    const c = createSessionListController({
      sessions: [{ id: "a", title: "A" }],
    })
    c.clear()
    expect(c.sessions().length).toBe(0)
  })

  it("createSessionListController.setQuery 模糊搜索 id", () => {
    const c = createSessionListController({
      sessions: [
        { id: "abc-123", title: "Alpha" },
        { id: "def-456", title: "Beta" },
      ],
    })
    c.setQuery("abc")
    expect(c.filtered().length).toBe(1)
    expect(c.filtered()[0]!.id).toBe("abc-123")
  })

  it("createSessionListController.setQuery 模糊搜索 title", () => {
    const c = createSessionListController({
      sessions: [
        { id: "abc-123", title: "Alpha" },
        { id: "def-456", title: "Beta" },
      ],
    })
    c.setQuery("beta")
    expect(c.filtered().length).toBe(1)
    expect(c.filtered()[0]!.id).toBe("def-456")
  })

  it("createSessionListController.setQuery 空查询显示全部", () => {
    const c = createSessionListController({
      sessions: [{ id: "a" }, { id: "b" }],
    })
    c.setQuery("")
    expect(c.filtered().length).toBe(2)
  })

  it("createSessionListController.select 设置 selectedId", () => {
    const c = createSessionListController()
    c.select("xyz")
    expect(c.selectedId()).toBe("xyz")
    expect(c.isSelected("xyz")).toBe(true)
    expect(c.isSelected("other")).toBe(false)
  })

  it("createSessionListController.formatTitle 截断超长标题", () => {
    const c = createSessionListController()
    const long = "x".repeat(100)
    const formatted = c.formatTitle(long)
    expect(formatted.length).toBe(SESSION_TITLE_MAX_LENGTH)
    expect(formatted.endsWith("...")).toBe(true)
  })

  it("createSessionListController.formatTitle 短标题原样返回", () => {
    const c = createSessionListController()
    expect(c.formatTitle("short")).toBe("short")
  })

  it("createSessionListController 初始数据注入", () => {
    const c = createSessionListController({
      sessions: [{ id: "init", title: "Initial" }],
      selectedId: "init",
    })
    expect(c.sessions().length).toBe(1)
    expect(c.selectedId()).toBe("init")
  })
})
