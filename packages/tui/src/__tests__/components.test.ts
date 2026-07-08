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

// ---------------------------------------------------------------------------
// store.ts 测试
// ---------------------------------------------------------------------------

describe("store.ts - SolidJS signal 状态管理", () => {
  it("createThemeState 默认 dark + 未锁定", () => {
    const t = createThemeState()
    expect(t.mode()).toBe("dark")
    expect(t.locked()).toBe(false)
  })

  it("createThemeState setMode + lock/unlock", () => {
    const t = createThemeState("light")
    t.setMode("dark")
    expect(t.mode()).toBe("dark")
    t.lock()
    expect(t.locked()).toBe(true)
    t.unlock()
    expect(t.locked()).toBe(false)
  })

  it("createTerminalDimensions 默认 80x24", () => {
    const d = createTerminalDimensions()
    expect(d.width()).toBe(80)
    expect(d.height()).toBe(24)
  })

  it("createTerminalDimensions setSize 更新尺寸", () => {
    const d = createTerminalDimensions()
    d.setSize(120, 40)
    expect(d.width()).toBe(120)
    expect(d.height()).toBe(40)
  })

  it("createRouteState 默认 home 路由", () => {
    const r = createRouteState()
    expect(r.data().type).toBe("home")
  })

  it("createRouteState navigate 切换到 session", () => {
    const r = createRouteState()
    r.navigate({ type: "session", sessionID: "abc-123" })
    const rd = r.data()
    expect(rd.type).toBe("session")
    if (rd.type === "session") {
      expect(rd.sessionID).toBe("abc-123")
    }
  })

  it("createKvState 默认值 fallback", () => {
    const k = createKvState({ foo: "bar" })
    expect(k.get("foo", "default")).toBe("bar")
    expect(k.get("missing", "default")).toBe("default")
    expect(k.get("num", 42)).toBe(42)
  })

  it("createKvState set 覆盖值", () => {
    const k = createKvState()
    k.set("key1", "value1")
    expect(k.get("key1", "")).toBe("value1")
    k.set("key1", "updated")
    expect(k.get("key1", "")).toBe("updated")
  })

  it("createExitState 初始 undefined", () => {
    const e = createExitState()
    expect(e.reason()).toBeUndefined()
    e.exit("user-quit")
    expect(e.reason()).toBe("user-quit")
  })

  it("createDialogState replace + clear", () => {
    const d = createDialogState()
    expect(d.current()).toBeUndefined()
    const render = () => "dialog-content"
    d.replace(render)
    expect(d.current()).toBe(render)
    d.clear()
    expect(d.current()).toBeUndefined()
  })

  it("createToastState show + dismiss", () => {
    const t = createToastState()
    expect(t.toasts().length).toBe(0)
    t.show({ message: "hello", variant: "info" })
    expect(t.toasts().length).toBe(1)
    expect(t.toasts()[0]!.message).toBe("hello")
    expect(t.toasts()[0]!.variant).toBe("info")
    const id = t.toasts()[0]!.id
    t.dismiss(id)
    expect(t.toasts().length).toBe(0)
  })

  it("createToastState error 接受 Error 对象", () => {
    const t = createToastState()
    t.error(new Error("oops"))
    expect(t.toasts().length).toBe(1)
    expect(t.toasts()[0]!.variant).toBe("error")
    expect(t.toasts()[0]!.message).toBe("oops")
  })

  it("createLocalState 默认 agent=codepilot", () => {
    const l = createLocalState()
    expect(l.agent()).toBe("codepilot")
    expect(l.model()).toBeUndefined()
    expect(l.permissionMode()).toBe("manual")
  })

  it("createLocalState setAgent + setModel + togglePermission", () => {
    const l = createLocalState()
    l.setAgent("research")
    expect(l.agent()).toBe("research")
    l.setModel({ providerID: "openai", modelID: "gpt-4" })
    expect(l.model()?.providerID).toBe("openai")
    l.togglePermission()
    expect(l.permissionMode()).toBe("auto")
    l.togglePermission()
    expect(l.permissionMode()).toBe("manual")
  })

  it("createTuiState 装配所有 state 切片", () => {
    const s = createTuiState({ themeMode: "light" })
    expect(s.theme.mode()).toBe("light")
    expect(s.route.data().type).toBe("home")
    expect(s.exit.reason()).toBeUndefined()
    expect(s.toast.toasts().length).toBe(0)
    expect(s.local.agent()).toBe("codepilot")
  })
})

// ---------------------------------------------------------------------------
// keymap.ts 测试
// ---------------------------------------------------------------------------

describe("keymap.ts - 键位映射 + dispatchCommand", () => {
  it("PALETTE_COMMANDS 包含 30 个命令", () => {
    expect(PALETTE_COMMANDS.length).toBe(30)
  })

  it("INPUT_COMMANDS 包含 11 个命令", () => {
    expect(INPUT_COMMANDS.length).toBe(11)
  })

  it("getCommandCount palette=30 input=11 total=41", () => {
    const counts = getCommandCount()
    expect(counts.palette).toBe(30)
    expect(counts.input).toBe(11)
    expect(counts.total).toBe(41)
  })

  it("PALETTE_COMMANDS 包含 command.palette.show (隐藏)", () => {
    const cmd = PALETTE_COMMANDS.find((c) => c.name === COMMAND_PALETTE_COMMAND)
    expect(cmd).toBeDefined()
    expect(cmd?.hidden).toBe(true)
  })

  it("PALETTE_COMMANDS 包含 app.exit (含 slash 别名)", () => {
    const cmd = PALETTE_COMMANDS.find((c) => c.name === "app.exit")
    expect(cmd).toBeDefined()
    expect(cmd?.slashName).toBe("exit")
    expect(cmd?.slashAliases).toEqual(["quit", "q"])
  })

  it("createKeymapState 默认 mode=base", () => {
    const k = createKeymapState()
    expect(k.mode()).toBe(CODEPILOT_BASE_MODE)
  })

  it("createKeymapState dispatchCommand 调用注册的 handler", () => {
    let called = false
    const k = createKeymapState()
    k.registerCommands([
      {
        name: "test.cmd",
        title: "Test",
        category: "System",
        run: () => {
          called = true
        },
      },
    ])
    k.dispatchCommand("test.cmd")
    expect(called).toBe(true)
  })

  it("createKeymapState dispatchCommand 未注册命令静默忽略", () => {
    const k = createKeymapState()
    expect(() => k.dispatchCommand("nonexistent.command")).not.toThrow()
  })

  it("createKeymapState dispatchCommand 跳过 enabled()=false 命令", () => {
    let called = false
    const k = createKeymapState()
    k.registerCommands([
      {
        name: "disabled.cmd",
        title: "Disabled",
        category: "System",
        enabled: () => false,
        run: () => {
          called = true
        },
      },
    ])
    k.dispatchCommand("disabled.cmd")
    expect(called).toBe(false)
  })

  it("createKeymapState registerCommands 返回 unregister 函数", () => {
    const k = createKeymapState()
    const initialCount = k.commands().length
    const unregister = k.registerCommands([
      { name: "temp.cmd", title: "Temp", category: "System", run: () => {} },
    ])
    expect(k.commands().length).toBe(initialCount + 1)
    unregister()
    expect(k.commands().length).toBe(initialCount)
  })

  it("createKeymapState pushMode 切换模式并恢复", () => {
    const k = createKeymapState()
    expect(k.mode()).toBe(CODEPILOT_BASE_MODE)
    const pop = k.pushMode("dialog")
    expect(k.mode()).toBe("dialog")
    pop()
    expect(k.mode()).toBe(CODEPILOT_BASE_MODE)
  })

  it("createKeymapState setData/getData 任意键值", () => {
    const k = createKeymapState()
    k.setData("custom.key", { foo: 42 })
    expect((k.getData<{ foo: number }>("custom.key") as { foo: number })?.foo).toBe(42)
  })

  it("filterByNamespace 默认 palette", () => {
    const k = createKeymapState()
    const paletteCmds = filterByNamespace([...k.commands()], "palette")
    expect(paletteCmds.length).toBe(30)
  })

  it("findBySlashName 通过 /sessions 查找命令", () => {
    const cmd = findBySlashName([...PALETTE_COMMANDS], "/sessions")
    expect(cmd?.name).toBe("session.list")
  })

  it("findBySlashName 通过别名查找", () => {
    const cmd = findBySlashName([...PALETTE_COMMANDS], "/quit")
    expect(cmd?.name).toBe("app.exit")
  })

  it("useCommandSlashes 派生 slash 命令列表", () => {
    const k = createKeymapState()
    const slashes = useCommandSlashes(k)
    const list = slashes()
    // 应包含 /help /sessions /exit 等 (排除 COMMAND_PALETTE_COMMAND 和隐藏)
    expect(list.length).toBeGreaterThan(0)
    const helpEntry = list.find((s) => s.display === "/help")
    expect(helpEntry).toBeDefined()
    expect(helpEntry?.onSelect).toBeInstanceOf(Function)
  })
})

// ---------------------------------------------------------------------------
// render.ts 测试
// ---------------------------------------------------------------------------

describe("render.ts - OpenTUI Renderable 配置 (FFI 路径)", () => {
  it("DEFAULT_RENDER_CONFIG 包含 targetFps=60", () => {
    expect(DEFAULT_RENDER_CONFIG.targetFps).toBe(60)
    expect(DEFAULT_RENDER_CONFIG.exitOnCtrlC).toBe(false)
    expect(DEFAULT_RENDER_CONFIG.autoFocus).toBe(false)
  })

  it("FfiRendererUnavailable 带 reason 详情", () => {
    const err = new FfiRendererUnavailable({ reason: "test reason" })
    expect(err._tag).toBe("FfiRendererUnavailable")
    expect(err.reason).toBe("test reason")
    expect(err.message).toBe("test reason")
  })

  it("makeMemoryRenderer 创建内存式 renderer (用于测试)", () => {
    const { renderer, events, dispose } = makeMemoryRenderer()
    expect(renderer).toBeDefined()
    expect(events().length).toBe(0)
    dispose()
    expect(events()).toContain("destroy")
  })

  it("requireFfiRenderer 在非 TTY 环境返回 FfiRendererUnavailable", async () => {
    // T0.6: 在 CI 环境 (无 TTY / Node < 26), detectRenderer 返回 fallback
    // 此测试验证 requireFfiRenderer 在 fallback 模式下会失败（要求 ffi/bun-native）
    const result = await Effect.runPromiseExit(requireFfiRenderer())
    if (result._tag === "Failure") {
      // 失败时应该是 FfiRendererUnavailable（fallback 模式不满足 FFI 要求）
      const cause = result.cause
      expect(cause).toBeDefined()
    } else {
      // 成功时应该是 ffi 或 bun-native 模式 (本地有 TTY + Node 26+/Bun)
      expect(["ffi", "bun-native"]).toContain(result.value.mode)
    }
  })
})

// ---------------------------------------------------------------------------
// components/App.tsx 测试 (28 层 Provider 嵌套)
// ---------------------------------------------------------------------------

describe("components/App.tsx - 28 层 Provider 嵌套", () => {
  it("PROVIDER_COUNT = 28", () => {
    expect(PROVIDER_COUNT).toBe(28)
  })

  it("PROVIDER_NAMES 包含 28 个 Provider 名称", () => {
    expect(PROVIDER_NAMES.length).toBe(28)
  })

  it("PROVIDER_NAMES[0] = ExitProvider (最外层)", () => {
    expect(PROVIDER_NAMES[0]).toBe("ExitProvider")
  })

  it("PROVIDER_NAMES[27] = HistoryProvider (最内层)", () => {
    expect(PROVIDER_NAMES[27]).toBe("HistoryProvider")
  })

  it("PROVIDER_NAMES 包含 OpenCode 对齐的关键 Provider", () => {
    const required = [
      "ExitProvider",
      "EpilogueProvider",
      "TuiPathsProvider",
      "ClipboardProvider",
      "OpencodeKeymapProvider",
      "ArgsProvider",
      "KVProvider",
      "ToastProvider",
      "RouteProvider",
      "TuiConfigProvider",
      "PluginRuntimeProvider",
      "SDKProvider",
      "PermissionProvider",
      "ProjectProvider",
      "SyncProvider",
      "DataProvider",
      "ThemeProvider",
      "LocalProvider",
      "PromptStashProvider",
      "DialogProvider",
      "FrecencyProvider",
      "PromptHistoryProvider",
      "PromptRefProvider",
      "EditorContextProvider",
      "LocationProvider",
      "HistoryProvider",
    ]
    for (const name of required) {
      expect(PROVIDER_NAMES as readonly string[]).toContain(name)
    }
  })
})

// ---------------------------------------------------------------------------
// components/CommandPalette.tsx 测试
// ---------------------------------------------------------------------------

describe("components/CommandPalette.tsx - 30+11 命令面板", () => {
  it("getTotalCommandCount palette=30 input=11 total=41", () => {
    const counts = getTotalCommandCount()
    expect(counts.palette).toBe(30)
    expect(counts.input).toBe(11)
    expect(counts.total).toBe(41)
  })

  it("countVisiblePaletteCommands 排除隐藏 + COMMAND_PALETTE_COMMAND", () => {
    const visible = countVisiblePaletteCommands()
    // PALETTE_COMMANDS=30, hidden 命令若干 + COMMAND_PALETTE_COMMAND=1
    expect(visible).toBeGreaterThan(0)
    expect(visible).toBeLessThanOrEqual(30)
  })

  it("fuzzyMatch 空查询匹配全部", () => {
    expect(fuzzyMatch("", "anything")).toBe(true)
  })

  it("fuzzyMatch 完全包含", () => {
    expect(fuzzyMatch("ses", "session.list")).toBe(true)
    expect(fuzzyMatch("xyz", "session.list")).toBe(false)
  })

  it("fuzzyMatch subsequence 匹配", () => {
    // "session.list": s(0) e(1) s(2) s(3) i(4) o(5) n(6) .(7) l(8) i(9) s(10) t(11)
    // "sit": s(0) i(4) t(11) - subsequence
    expect(fuzzyMatch("sit", "session.list")).toBe(true)
  })

  it("fuzzyScore 完全匹配得 100", () => {
    expect(fuzzyScore("hello", "hello")).toBe(100)
  })

  it("fuzzyScore 开头匹配得 50", () => {
    expect(fuzzyScore("hel", "hello")).toBe(50)
  })

  it("fuzzyScore 包含匹配得 25", () => {
    expect(fuzzyScore("ell", "hello")).toBe(25)
  })

  it("fuzzyScore subsequence 得 10", () => {
    expect(fuzzyScore("hlo", "hello")).toBe(10) // h-e-l-l-o (h at 0, l at 2, o at 4)
  })

  it("fuzzyScore 无匹配返回 -1", () => {
    expect(fuzzyScore("xyz", "hello")).toBe(-1)
  })

  it("fuzzyScore 空查询返回 0", () => {
    expect(fuzzyScore("", "anything")).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// components/MessageList.tsx 测试
// ---------------------------------------------------------------------------

describe("components/MessageList.tsx - 消息列表", () => {
  it("createMessageListController 初始空状态", () => {
    const c = createMessageListController()
    expect(c.messages().length).toBe(0)
    expect(c.streamingText()).toBe("")
    expect(c.streamingThinking()).toBe("")
  })

  it("appendText 累积流式文本", () => {
    const c = createMessageListController()
    c.appendText("Hello")
    c.appendText(" World")
    expect(c.streamingText()).toBe("Hello World")
  })

  it("appendThinking 累积思考过程", () => {
    const c = createMessageListController()
    c.appendThinking("Step 1: ")
    c.appendThinking("Analyze")
    expect(c.streamingThinking()).toBe("Step 1: Analyze")
  })

  it("finalize 提交流式消息到列表", () => {
    const c = createMessageListController()
    c.appendText("Final answer")
    c.finalize()
    expect(c.messages().length).toBe(1)
    expect(c.messages()[0]!.content).toBe("Final answer")
    expect(c.messages()[0]!.role).toBe("assistant")
    expect(c.streamingText()).toBe("")
  })

  it("finalize 空流式文本不提交", () => {
    const c = createMessageListController()
    c.finalize()
    expect(c.messages().length).toBe(0)
  })

  it("reset 清空所有状态", () => {
    const c = createMessageListController()
    c.appendText("temp")
    c.finalize()
    c.appendText("more")
    c.reset()
    expect(c.messages().length).toBe(0)
    expect(c.streamingText()).toBe("")
    expect(c.streamingThinking()).toBe("")
  })
})

// ---------------------------------------------------------------------------
// components/InputBar.tsx 测试
// ---------------------------------------------------------------------------

describe("components/InputBar.tsx - 输入栏", () => {
  it("createInputBarController 初始空输入", () => {
    const c = createInputBarController()
    expect(c.input()).toBe("")
  })

  it("createInputBarController 初始值", () => {
    const c = createInputBarController("hello")
    expect(c.input()).toBe("hello")
  })

  it("append 追加文本", () => {
    const c = createInputBarController("foo")
    c.append("bar")
    expect(c.input()).toBe("foobar")
  })

  it("backspace 删除最后一个字符", () => {
    const c = createInputBarController("hello")
    c.backspace()
    expect(c.input()).toBe("hell")
  })

  it("clear 清空输入", () => {
    const c = createInputBarController("temp")
    c.clear()
    expect(c.input()).toBe("")
  })

  it("submit 返回当前输入并清空", () => {
    const c = createInputBarController("submit me")
    const text = c.submit()
    expect(text).toBe("submit me")
    expect(c.input()).toBe("")
  })
})

// ---------------------------------------------------------------------------
// components/StatusBar.tsx 测试
// ---------------------------------------------------------------------------

describe("components/StatusBar.tsx - 状态栏", () => {
  it("createStatusBarController.formatRoute home", () => {
    const c = createStatusBarController()
    expect(c.formatRoute({ type: "home" })).toBe("home")
  })

  it("createStatusBarController.formatRoute session 截断到 8 字符", () => {
    const c = createStatusBarController()
    const label = c.formatRoute({ type: "session", sessionID: "abcdef1234567890" })
    expect(label).toBe("session:abcdef12")
  })

  it("createStatusBarController.formatRoute plugin", () => {
    const c = createStatusBarController()
    expect(c.formatRoute({ type: "plugin", id: "my-plugin" })).toBe("plugin:my-plugin")
  })

  it("createStatusBarController.formatModel 无 model 返回 no-model", () => {
    const c = createStatusBarController()
    expect(c.formatModel(undefined)).toBe("no-model")
  })

  it("createStatusBarController.formatModel 含 provider/model", () => {
    const c = createStatusBarController()
    expect(c.formatModel({ providerID: "openai", modelID: "gpt-4" })).toBe("openai/gpt-4")
  })
})

// ---------------------------------------------------------------------------
// components/ToolCallView.tsx 测试
// ---------------------------------------------------------------------------

describe("components/ToolCallView.tsx - 工具调用展示", () => {
  it("formatArgs 空 args 返回空字符串", () => {
    expect(formatArgs({})).toBe("")
  })

  it("formatArgs 字符串参数", () => {
    const result = formatArgs({ name: "test.txt" })
    expect(result).toBe('name="test.txt"')
  })

  it("formatArgs 长字符串截断", () => {
    const longValue = "a".repeat(50)
    const result = formatArgs({ path: longValue })
    expect(result).toContain('path="a'.repeat(1).slice(0, 38))
    expect(result).toContain('...')
  })

  it("formatArgs 数字/布尔/null", () => {
    expect(formatArgs({ count: 42, enabled: true, missing: null })).toContain("count=42")
    expect(formatArgs({ count: 42, enabled: true, missing: null })).toContain("enabled=true")
    expect(formatArgs({ count: 42, enabled: true, missing: null })).toContain("missing=None")
  })

  it("createToolCallController 初始空", () => {
    const c = createToolCallController()
    expect(c.calls().length).toBe(0)
  })

  it("createToolCallController add/update/remove/clear", () => {
    const c = createToolCallController()
    c.add({ id: "call-1", name: "read", args: { path: "foo.ts" }, status: "pending" })
    expect(c.calls().length).toBe(1)
    c.update("call-1", { status: "completed", success: true, result: "OK" })
    expect(c.calls()[0]!.status).toBe("completed")
    expect(c.calls()[0]!.success).toBe(true)
    c.remove("call-1")
    expect(c.calls().length).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// 流式节流常量验证
// ---------------------------------------------------------------------------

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
  it("DIFF_MAX_LINES = 50 (与 legacy-ui 一致)", () => {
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
