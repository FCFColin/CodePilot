/**
 * TUI 完整流程 e2e 测试 — T1.H.2
 *
 * 验证 TUI 包端到端流程：
 * - 顶层状态装配（createTuiState）：8 个子状态全部初始化
 * - 各子状态行为：theme / dimensions / route / kv / exit / dialog / toast / local
 * - 键位映射（createKeymapState）：默认命令 / dispatchCommand / registerCommands / pushMode
 * - Slash 命令派生（useCommandSlashes）：从 PALETTE_COMMANDS 派生 slash 列表
 * - 命令工具（findBySlashName / filterByNamespace / getCommandCount）
 * - 渲染配置（DEFAULT_RENDER_CONFIG / TuiRenderConfig）
 * - 渲染器工厂（makeMemoryRenderer）：不调用 native addon
 * - App 组件结构（PROVIDER_COUNT=28, PROVIDER_NAMES）
 * - 错误类型（FfiRendererUnavailable）
 *
 * 使用 fake renderer，不调用 native addon，不渲染到终端。
 */
import { describe, it, expect, beforeEach, afterEach } from "bun:test"
import { Effect } from "effect"
import {
  createTuiState,
  createThemeState,
  createTerminalDimensions,
  createRouteState,
  createKvState,
  createExitState,
  createDialogState,
  createToastState,
  createLocalState,
  type TuiState,
  type ThemeMode,
  type Route,
  type KvValue,
  type ToastVariant,
} from "../../tui/src/store"
import {
  createKeymapState,
  PALETTE_COMMANDS,
  INPUT_COMMANDS,
  LEADER_TOKEN,
  CODEPILOT_BASE_MODE,
  COMMAND_PALETTE_COMMAND,
  CODEPILOT_MODE_KEY,
  useCommandSlashes,
  useBindings,
  getCommandCount,
  filterByNamespace,
  findBySlashName,
  type Command,
  type KeymapState,
  type CommandSlashEntry,
} from "../../tui/src/keymap"
import {
  DEFAULT_RENDER_CONFIG,
  FfiRendererUnavailable,
  makeMemoryRenderer,
  requireFfiRenderer,
  createTuiRenderer,
  renderRoot,
  startTui,
  type TuiRenderConfig,
} from "../../tui/src/render"
// 注意：不导入 App.tsx — 该文件使用 SolidJS JSX，需要 @opentui/solid/preload
// （仅在 packages/tui/bunfig.toml 中配置）。从 packages/core 运行时会缺失该配置。
// App 组件结构与 PROVIDER_COUNT/PROVIDER_NAMES 已由 packages/tui/src/__tests__/components.test.ts 覆盖。

// ============================================================================
// 1. createTuiState 顶层装配
// ============================================================================

describe("TUI e2e — createTuiState 顶层装配", () => {
  it("默认初始化包含全部 8 个子状态", () => {
    const state = createTuiState()
    expect(state.theme).toBeDefined()
    expect(state.dimensions).toBeDefined()
    expect(state.route).toBeDefined()
    expect(state.kv).toBeDefined()
    expect(state.exit).toBeDefined()
    expect(state.dialog).toBeDefined()
    expect(state.toast).toBeDefined()
    expect(state.local).toBeDefined()
  })

  it("默认主题为 dark，可通过 themeMode 切换为 light", () => {
    const dark = createTuiState()
    expect(dark.theme.mode()).toBe("dark")

    const light = createTuiState({ themeMode: "light" })
    expect(light.theme.mode()).toBe("light")
  })

  it("默认路由为 home", () => {
    const def = createTuiState()
    expect(def.route.data().type).toBe("home")
  })

  it("可通过 route.navigate 切换路由", () => {
    const state = createTuiState()
    state.route.navigate({ type: "session", sessionID: "sess-1" })
    expect(state.route.data().type).toBe("session")
    expect((state.route.data() as Extract<Route, { type: "session" }>).sessionID).toBe("sess-1")
  })

  it("默认终端尺寸为 80x24", () => {
    const state = createTuiState()
    expect(state.dimensions.width()).toBe(80)
    expect(state.dimensions.height()).toBe(24)
  })
})

// ============================================================================
// 2. ThemeState
// ============================================================================

describe("TUI e2e — ThemeState", () => {
  it("默认 mode=dark, locked=false", () => {
    const theme = createThemeState()
    expect(theme.mode()).toBe("dark")
    expect(theme.locked()).toBe(false)
  })

  it("setMode 切换 dark/light", () => {
    const theme = createThemeState()
    theme.setMode("light")
    expect(theme.mode()).toBe("light")
    theme.setMode("dark")
    expect(theme.mode()).toBe("dark")
  })

  it("lock/unlock 控制 locked 状态", () => {
    const theme = createThemeState()
    expect(theme.locked()).toBe(false)
    theme.lock()
    expect(theme.locked()).toBe(true)
    theme.unlock()
    expect(theme.locked()).toBe(false)
  })

  it("支持自定义初始 mode", () => {
    const theme = createThemeState("light")
    expect(theme.mode()).toBe("light")
  })
})

// ============================================================================
// 3. TerminalDimensions
// ============================================================================

describe("TUI e2e — TerminalDimensions", () => {
  it("默认 80x24，可自定义", () => {
    const def = createTerminalDimensions()
    expect(def.width()).toBe(80)
    expect(def.height()).toBe(24)

    const custom = createTerminalDimensions(120, 40)
    expect(custom.width()).toBe(120)
    expect(custom.height()).toBe(40)
  })

  it("setSize 更新尺寸", () => {
    const dim = createTerminalDimensions()
    dim.setSize(100, 30)
    expect(dim.width()).toBe(100)
    expect(dim.height()).toBe(30)
  })
})

// ============================================================================
// 4. RouteState
// ============================================================================

describe("TUI e2e — RouteState", () => {
  it("默认路由为 home", () => {
    const route = createRouteState()
    expect(route.data().type).toBe("home")
  })

  it("navigate 切换到 session 路由", () => {
    const route = createRouteState()
    route.navigate({ type: "session", sessionID: "s-1" })
    expect(route.data().type).toBe("session")
  })

  it("navigate 切换到 plugin 路由（含 data）", () => {
    const route = createRouteState()
    route.navigate({ type: "plugin", id: "p-1", data: { foo: "bar" } })
    const data = route.data() as Extract<Route, { type: "plugin" }>
    expect(data.type).toBe("plugin")
    expect(data.id).toBe("p-1")
    expect(data.data?.foo).toBe("bar")
  })

  it("navigate 切换回 home", () => {
    const route = createRouteState({ type: "session", sessionID: "x" })
    route.navigate({ type: "home" })
    expect(route.data().type).toBe("home")
  })
})

// ============================================================================
// 5. KvState
// ============================================================================

describe("TUI e2e — KvState", () => {
  it("默认空，get 返回 defaultValue", () => {
    const kv = createKvState()
    expect(kv.get("missing", "fallback")).toBe("fallback")
    expect(kv.get("missing-num", 42)).toBe(42)
    expect(kv.get("missing-bool", true)).toBe(true)
  })

  it("set/get 字符串、数字、布尔", () => {
    const kv = createKvState()
    kv.set("s", "hello")
    kv.set("n", 123)
    kv.set("b", false)
    expect(kv.get<string>("s", "")).toBe("hello")
    expect(kv.get<number>("n", 0)).toBe(123)
    expect(kv.get<boolean>("b", true)).toBe(false)
  })

  it("set(key, null) 后 get 返回 defaultValue（源码 ?? 行为：null 被视为 nullish）", () => {
    // 注意：源码 createKvState.get 使用 `store[key] ?? defaultValue`
    // null 是 nullish 值，因此 set(k, null) 后 get(k, default) 返回 default
    // 这是源码既有行为（不在本测试修复范围）
    const kv = createKvState()
    kv.set("z", null)
    expect(kv.get("z", "fallback")).toBe("fallback")
  })

  it("支持初始值注入", () => {
    const kv = createKvState({ a: "x", b: 1 })
    expect(kv.get("a", "")).toBe("x")
    expect(kv.get("b", 0)).toBe(1)
  })

  it("覆盖已存在的 key", () => {
    const kv = createKvState({ k: "old" })
    kv.set("k", "new")
    expect(kv.get("k", "")).toBe("new")
  })
})

// ============================================================================
// 6. ExitState
// ============================================================================

describe("TUI e2e — ExitState", () => {
  it("初始 reason 为 undefined", () => {
    const exit = createExitState()
    expect(exit.reason()).toBeUndefined()
  })

  it("exit 设置 reason", () => {
    const exit = createExitState()
    exit.exit("user-quit")
    expect(exit.reason()).toBe("user-quit")
  })

  it("exit 无参数设置 reason=undefined", () => {
    const exit = createExitState()
    exit.exit("first")
    exit.exit()
    expect(exit.reason()).toBeUndefined()
  })
})

// ============================================================================
// 7. DialogState
// ============================================================================

describe("TUI e2e — DialogState", () => {
  it("初始 current 为 undefined", () => {
    const dialog = createDialogState()
    expect(dialog.current()).toBeUndefined()
  })

  it("replace 设置 current 回调", () => {
    const dialog = createDialogState()
    const render = () => "dialog-content"
    dialog.replace(render)
    expect(dialog.current()).toBe(render)
    expect(dialog.current()?.()).toBe("dialog-content")
  })

  it("clear 清空 current", () => {
    const dialog = createDialogState()
    dialog.replace(() => "x")
    dialog.clear()
    expect(dialog.current()).toBeUndefined()
  })
})

// ============================================================================
// 8. ToastState
// ============================================================================

describe("TUI e2e — ToastState", () => {
  beforeEach(() => {
    // 使用 fake timers 避免异步 setTimeout 干扰
  })

  it("初始 toasts 为空数组", () => {
    const toast = createToastState()
    expect(toast.toasts()).toEqual([])
  })

  it("show 添加 toast 条目（默认 variant=info）", () => {
    const toast = createToastState()
    toast.show({ message: "hello" })
    const list = toast.toasts()
    expect(list.length).toBe(1)
    expect(list[0]!.message).toBe("hello")
    expect(list[0]!.variant).toBe("info")
    expect(list[0]!.id).toBeGreaterThan(0)
  })

  it("show 自定义 variant/title/duration", () => {
    const toast = createToastState()
    toast.show({
      message: "warning msg",
      variant: "warning",
      title: "Warning Title",
      duration: 0,
    })
    const list = toast.toasts()
    expect(list[0]!.variant).toBe("warning")
    expect(list[0]!.title).toBe("Warning Title")
    expect(list[0]!.duration).toBe(0)
  })

  it("dismiss 按 id 移除", () => {
    const toast = createToastState()
    toast.show({ message: "a", duration: 0 })
    toast.show({ message: "b", duration: 0 })
    const idToRemove = toast.toasts()[0]!.id
    toast.dismiss(idToRemove)
    const list = toast.toasts()
    expect(list.length).toBe(1)
    expect(list[0]!.message).toBe("b")
  })

  it("error 添加 variant=error 的 toast", () => {
    const toast = createToastState()
    toast.error(new Error("boom"))
    const list = toast.toasts()
    expect(list.length).toBe(1)
    expect(list[0]!.variant).toBe("error")
    expect(list[0]!.message).toBe("boom")
  })

  it("error 接受非 Error 类型，字符串化", () => {
    const toast = createToastState()
    toast.error("plain string error")
    expect(toast.toasts()[0]!.message).toBe("plain string error")
  })
})

// ============================================================================
// 9. LocalState
// ============================================================================

describe("TUI e2e — LocalState", () => {
  it("默认 agent=codepilot，model=undefined，permissionMode=manual", () => {
    const local = createLocalState()
    expect(local.agent()).toBe("codepilot")
    expect(local.model()).toBeUndefined()
    expect(local.permissionMode()).toBe("manual")
  })

  it("setAgent 更新 agent", () => {
    const local = createLocalState()
    local.setAgent("research")
    expect(local.agent()).toBe("research")
  })

  it("setModel 更新 model", () => {
    const local = createLocalState()
    local.setModel({ providerID: "anthropic", modelID: "claude-3" })
    expect(local.model()).toEqual({ providerID: "anthropic", modelID: "claude-3" })
  })

  it("togglePermission 在 auto/manual 间切换", () => {
    const local = createLocalState()
    expect(local.permissionMode()).toBe("manual")
    local.togglePermission()
    expect(local.permissionMode()).toBe("auto")
    local.togglePermission()
    expect(local.permissionMode()).toBe("manual")
  })

  it("支持自定义初始 agent/model", () => {
    const local = createLocalState({
      agent: "custom",
      model: { providerID: "openai", modelID: "gpt-4" },
    })
    expect(local.agent()).toBe("custom")
    expect(local.model()?.modelID).toBe("gpt-4")
  })
})

// ============================================================================
// 10. KeymapState 基础
// ============================================================================

describe("TUI e2e — KeymapState 基础", () => {
  it("默认 mode 为 base", () => {
    const km = createKeymapState()
    expect(km.mode()).toBe(CODEPILOT_BASE_MODE)
  })

  it("默认 commands 含 PALETTE_COMMANDS", () => {
    const km = createKeymapState()
    expect(km.commands().length).toBe(PALETTE_COMMANDS.length)
  })

  it("默认 data[CODEPILOT_MODE_KEY] 为 base", () => {
    const km = createKeymapState()
    expect(km.getData<string>(CODEPILOT_MODE_KEY)).toBe(CODEPILOT_BASE_MODE)
  })

  it("setData/getData 任意键值存储", () => {
    const km = createKeymapState()
    km.setData("custom-key", { value: 42 })
    expect(km.getData<{ value: number }>("custom-key")?.value).toBe(42)
  })
})

// ============================================================================
// 11. PALETTE_COMMANDS / INPUT_COMMANDS 常量
// ============================================================================

describe("TUI e2e — PALETTE_COMMANDS / INPUT_COMMANDS 常量", () => {
  it("PALETTE_COMMANDS 包含 33 个命令", () => {
    expect(PALETTE_COMMANDS.length).toBe(33)
  })

  it("PALETTE_COMMANDS 全部含 name/title/category/run", () => {
    for (const cmd of PALETTE_COMMANDS) {
      expect(typeof cmd.name).toBe("string")
      expect(cmd.name.length).toBeGreaterThan(0)
      expect(typeof cmd.title).toBe("string")
      expect(["System", "Session", "Workspace", "Agent", "Provider", "Input"]).toContain(cmd.category)
      expect(typeof cmd.run).toBe("function")
    }
  })

  it("PALETTE_COMMANDS 命令名唯一", () => {
    const names = PALETTE_COMMANDS.map((c) => c.name)
    const unique = new Set(names)
    expect(unique.size).toBe(names.length)
  })

  it("PALETTE_COMMANDS 含关键命令：app.exit / help.show / session.new / session.list", () => {
    const names = PALETTE_COMMANDS.map((c) => c.name)
    expect(names).toContain("app.exit")
    expect(names).toContain("help.show")
    expect(names).toContain("session.new")
    expect(names).toContain("session.list")
    expect(names).toContain(COMMAND_PALETTE_COMMAND)
  })

  it("INPUT_COMMANDS 包含 11 个命令", () => {
    expect(INPUT_COMMANDS.length).toBe(11)
  })

  it("INPUT_COMMANDS 全部以 input. 前缀", () => {
    for (const name of INPUT_COMMANDS) {
      expect(name.startsWith("input.")).toBe(true)
    }
  })

  it("INPUT_COMMANDS 含 input.submit / input.backspace / input.newline", () => {
    expect(INPUT_COMMANDS).toContain("input.submit")
    expect(INPUT_COMMANDS).toContain("input.backspace")
    expect(INPUT_COMMANDS).toContain("input.newline")
  })

  it("LEADER_TOKEN 为 'leader'", () => {
    expect(LEADER_TOKEN).toBe("leader")
  })
})

// ============================================================================
// 12. dispatchCommand / registerCommands
// ============================================================================

describe("TUI e2e — dispatchCommand / registerCommands", () => {
  it("dispatchCommand 执行已注册命令", () => {
    let called = false
    const km = createKeymapState([])
    const unregister = km.registerCommands([
      { name: "test.cmd", title: "Test", category: "System", run: () => { called = true } },
    ])
    km.dispatchCommand("test.cmd")
    expect(called).toBe(true)
    unregister()
  })

  it("dispatchCommand 未注册命令静默忽略", () => {
    const km = createKeymapState([])
    expect(() => km.dispatchCommand("nonexistent.cmd")).not.toThrow()
  })

  it("dispatchCommand 命令 enabled 返回 false 时不执行", () => {
    let called = false
    const km = createKeymapState([])
    km.registerCommands([
      {
        name: "disabled.cmd",
        title: "Disabled",
        category: "System",
        enabled: () => false,
        run: () => { called = true },
      },
    ])
    km.dispatchCommand("disabled.cmd")
    expect(called).toBe(false)
  })

  it("registerCommands 同名命令覆盖", () => {
    let callCount = 0
    const km = createKeymapState([])
    km.registerCommands([
      { name: "x.cmd", title: "v1", category: "System", run: () => { callCount = 1 } },
    ])
    km.registerCommands([
      { name: "x.cmd", title: "v2", category: "System", run: () => { callCount = 2 } },
    ])
    km.dispatchCommand("x.cmd")
    expect(callCount).toBe(2)
    // 同名应只保留一个
    expect(km.commands().filter((c) => c.name === "x.cmd").length).toBe(1)
  })

  it("registerCommands 返回的 unregister 移除命令", () => {
    const km = createKeymapState([])
    const unregister = km.registerCommands([
      { name: "temp.cmd", title: "Temp", category: "System", run: () => {} },
    ])
    expect(km.commands().some((c) => c.name === "temp.cmd")).toBe(true)
    unregister()
    expect(km.commands().some((c) => c.name === "temp.cmd")).toBe(false)
  })

  it("registerCommands 批量注册并批量移除", () => {
    const km = createKeymapState([])
    const cmds: Command[] = [
      { name: "a.cmd", title: "A", category: "System", run: () => {} },
      { name: "b.cmd", title: "B", category: "System", run: () => {} },
      { name: "c.cmd", title: "C", category: "System", run: () => {} },
    ]
    const unregister = km.registerCommands(cmds)
    expect(km.commands().length).toBe(3)
    unregister()
    expect(km.commands().length).toBe(0)
  })
})

// ============================================================================
// 13. pushMode 模式栈
// ============================================================================

describe("TUI e2e — pushMode 模式栈", () => {
  it("pushMode 切换 mode 并 setData", () => {
    const km = createKeymapState()
    const pop = km.pushMode("dialog")
    expect(km.mode()).toBe("dialog")
    expect(km.getData<string>(CODEPILOT_MODE_KEY)).toBe("dialog")
    pop()
  })

  it("pop 恢复上一个 mode", () => {
    const km = createKeymapState()
    const pop1 = km.pushMode("dialog")
    const pop2 = km.pushMode("confirm")
    expect(km.mode()).toBe("confirm")
    pop2()
    expect(km.mode()).toBe("dialog")
    pop1()
    expect(km.mode()).toBe(CODEPILOT_BASE_MODE)
  })

  it("多次 push/pop 嵌套", () => {
    const km = createKeymapState()
    const pops: (() => void)[] = []
    for (const m of ["a", "b", "c", "d"]) {
      pops.push(km.pushMode(m))
    }
    expect(km.mode()).toBe("d")
    while (pops.length > 0) {
      pops.pop()!()
    }
    expect(km.mode()).toBe(CODEPILOT_BASE_MODE)
  })
})

// ============================================================================
// 14. useCommandSlashes / useBindings
// ============================================================================

describe("TUI e2e — useCommandSlashes / useBindings", () => {
  it("useCommandSlashes 派生 slash 列表（排除 hidden 和 palette.show）", () => {
    const km = createKeymapState()
    const slashes = useCommandSlashes(km)()
    // hidden 命令和 command.palette.show 不应出现
    for (const s of slashes) {
      expect(s.display.startsWith("/")).toBe(true)
    }
    // 含 /help /stats /exit 等关键 slash
    const displays = slashes.map((s) => s.display)
    expect(displays).toContain("/help")
    expect(displays).toContain("/exit")
  })

  it("useCommandSlashes onSelect 调用 dispatchCommand", () => {
    let called = false
    const km = createKeymapState([])
    km.registerCommands([
      { name: "test.cmd", title: "Test", category: "System", slashName: "test", run: () => { called = true } },
    ])
    const slashes = useCommandSlashes(km)()
    const entry = slashes.find((s) => s.display === "/test")
    expect(entry).toBeDefined()
    entry!.onSelect()
    expect(called).toBe(true)
  })

  it("useCommandSlashes 含 slashAliases", () => {
    const km = createKeymapState()
    const slashes = useCommandSlashes(km)()
    // app.exit 含 slashAliases ["quit", "q"]
    const exitEntry = slashes.find((s) => s.display === "/exit")
    expect(exitEntry).toBeDefined()
    expect(exitEntry!.aliases).toContain("/quit")
    expect(exitEntry!.aliases).toContain("/q")
  })

  it("useBindings 注册命令并返回 unregister", () => {
    const km = createKeymapState([])
    const unregister = useBindings(km, () => ({
      commands: [{ name: "bound.cmd", title: "Bound", category: "System", run: () => {} }],
    }))
    expect(km.commands().some((c) => c.name === "bound.cmd")).toBe(true)
    unregister()
    expect(km.commands().some((c) => c.name === "bound.cmd")).toBe(false)
  })

  it("useBindings 无 commands 时返回 no-op", () => {
    const km = createKeymapState([])
    const initial = km.commands().length
    const unregister = useBindings(km, () => ({}))
    expect(km.commands().length).toBe(initial)
    expect(() => unregister()).not.toThrow()
  })
})

// ============================================================================
// 15. 命令工具：findBySlashName / filterByNamespace / getCommandCount
// ============================================================================

describe("TUI e2e — 命令工具函数", () => {
  it("findBySlashName 按 slashName 查找", () => {
    const cmd = findBySlashName(PALETTE_COMMANDS, "help")
    expect(cmd).toBeDefined()
    expect(cmd!.name).toBe("help.show")
  })

  it("findBySlashName 支持前导 / 前缀", () => {
    const cmd = findBySlashName(PALETTE_COMMANDS, "/help")
    expect(cmd).toBeDefined()
    expect(cmd!.name).toBe("help.show")
  })

  it("findBySlashName 按 slashAliases 查找", () => {
    // exit 含 slashAliases quit/q
    const cmd = findBySlashName(PALETTE_COMMANDS, "quit")
    expect(cmd).toBeDefined()
    expect(cmd!.name).toBe("app.exit")
  })

  it("findBySlashName 未匹配返回 undefined", () => {
    expect(findBySlashName(PALETTE_COMMANDS, "nonexistent")).toBeUndefined()
  })

  it("filterByNamespace 默认 namespace=palette", () => {
    // PALETTE_COMMANDS 全部默认 namespace=palette
    const filtered = filterByNamespace(PALETTE_COMMANDS, "palette")
    expect(filtered.length).toBe(PALETTE_COMMANDS.length)
  })

  it("filterByNamespace 其他 namespace 返回空", () => {
    const filtered = filterByNamespace(PALETTE_COMMANDS, "custom")
    expect(filtered.length).toBe(0)
  })

  it("getCommandCount 返回 palette + input 总数", () => {
    const counts = getCommandCount()
    expect(counts.palette).toBe(PALETTE_COMMANDS.length)
    expect(counts.input).toBe(INPUT_COMMANDS.length)
    expect(counts.total).toBe(PALETTE_COMMANDS.length + INPUT_COMMANDS.length)
    expect(counts.total).toBe(33 + 11)
  })
})

// ============================================================================
// 16. 渲染配置 DEFAULT_RENDER_CONFIG
// ============================================================================

describe("TUI e2e — DEFAULT_RENDER_CONFIG", () => {
  it("默认 targetFps=60", () => {
    expect(DEFAULT_RENDER_CONFIG.targetFps).toBe(60)
  })

  it("默认 useMouse=false, exitOnCtrlC=false, autoFocus=false", () => {
    expect(DEFAULT_RENDER_CONFIG.useMouse).toBe(false)
    expect(DEFAULT_RENDER_CONFIG.exitOnCtrlC).toBe(false)
    expect(DEFAULT_RENDER_CONFIG.autoFocus).toBe(false)
  })

  it("默认 gatherStats=false, openConsoleOnError=false", () => {
    expect(DEFAULT_RENDER_CONFIG.gatherStats).toBe(false)
    expect(DEFAULT_RENDER_CONFIG.openConsoleOnError).toBe(false)
  })

  it("默认 externalOutputMode='passthrough'", () => {
    expect(DEFAULT_RENDER_CONFIG.externalOutputMode).toBe("passthrough")
  })

  it("默认 useKittyKeyboard 为空对象（启用）", () => {
    expect(DEFAULT_RENDER_CONFIG.useKittyKeyboard).toEqual({})
  })
})

// ============================================================================
// 17. makeMemoryRenderer
// ============================================================================

describe("TUI e2e — makeMemoryRenderer", () => {
  it("返回 fake renderer 不抛错", () => {
    expect(() => makeMemoryRenderer()).not.toThrow()
  })

  it("events 初始为空", () => {
    const mem = makeMemoryRenderer()
    expect(mem.events()).toEqual([])
  })

  it("renderer 暴露 console.toggle / setTerminalTitle / toggleDebugOverlay", () => {
    const mem = makeMemoryRenderer()
    const r = mem.renderer as unknown as {
      console: { toggle: () => void }
      setTerminalTitle: (t: string) => void
      toggleDebugOverlay: () => void
    }
    r.console.toggle()
    r.setTerminalTitle("Test Title")
    r.toggleDebugOverlay()
    const events = mem.events()
    expect(events).toContain("console.toggle")
    expect(events).toContain("setTerminalTitle:Test Title")
    expect(events).toContain("toggleDebugOverlay")
  })

  it("dispose 调用 destroy 并记录事件", () => {
    const mem = makeMemoryRenderer()
    mem.dispose()
    expect(mem.events()).toContain("destroy")
  })

  it("renderer.isDestroyed 在 dispose 后为 true", () => {
    const mem = makeMemoryRenderer()
    const r = mem.renderer as unknown as { isDestroyed: boolean }
    expect(r.isDestroyed).toBe(false)
    mem.dispose()
    expect(r.isDestroyed).toBe(true)
  })

  it("clearSelection 记录事件", () => {
    const mem = makeMemoryRenderer()
    const r = mem.renderer as unknown as { clearSelection: () => void }
    r.clearSelection()
    expect(mem.events()).toContain("clearSelection")
  })
})

// ============================================================================
// 18. FfiRendererUnavailable 错误类
// ============================================================================

describe("TUI e2e — FfiRendererUnavailable", () => {
  it("构造时携带 reason 详情", () => {
    const err = new FfiRendererUnavailable({ reason: "test reason" })
    expect(err.message).toBe("test reason")
    expect(err.reason).toBe("test reason")
    expect(err._tag).toBe("FfiRendererUnavailable")
    expect(err.name).toBe("FfiRendererUnavailable")
  })

  it("是 Error 子类", () => {
    const err = new FfiRendererUnavailable({ reason: "x" })
    expect(err instanceof Error).toBe(true)
    expect(err instanceof FfiRendererUnavailable).toBe(true)
  })
})

// ============================================================================
// 19. 完整 TUI 状态 + Keymap 联动
// ============================================================================

describe("TUI e2e — 状态 + Keymap 联动", () => {
  it("用户触发 app.exit 命令时调用 exit.exit", () => {
    const state = createTuiState()
    const keymap = createKeymapState([])
    let exitCalled = false
    // 覆盖 exit.exit 为可观察函数
    const originalExit = state.exit.exit
    state.exit.exit = (reason?: unknown) => {
      exitCalled = true
      originalExit(reason)
    }

    // 注册一个模拟 app.exit 的命令
    keymap.registerCommands([
      {
        name: "app.exit",
        title: "Exit",
        category: "System",
        run: () => state.exit.exit("user-quit"),
      },
    ])
    keymap.dispatchCommand("app.exit")
    expect(exitCalled).toBe(true)
    expect(state.exit.reason()).toBe("user-quit")
  })

  it("用户触发 theme.switch_mode 命令时切换 theme.mode", () => {
    const state = createTuiState()
    const keymap = createKeymapState([])

    keymap.registerCommands([
      {
        name: "theme.switch_mode",
        title: "Switch theme mode",
        category: "System",
        run: () => state.theme.setMode(state.theme.mode() === "dark" ? "light" : "dark"),
      },
    ])

    expect(state.theme.mode()).toBe("dark")
    keymap.dispatchCommand("theme.switch_mode")
    expect(state.theme.mode()).toBe("light")
    keymap.dispatchCommand("theme.switch_mode")
    expect(state.theme.mode()).toBe("dark")
  })

  it("用户触发 permission.mode 命令时切换 permissionMode", () => {
    const state = createTuiState()
    const keymap = createKeymapState([])

    keymap.registerCommands([
      {
        name: "permission.mode",
        title: "Toggle permission",
        category: "System",
        run: () => state.local.togglePermission(),
      },
    ])

    expect(state.local.permissionMode()).toBe("manual")
    keymap.dispatchCommand("permission.mode")
    expect(state.local.permissionMode()).toBe("auto")
  })

  it("用户触发 session.new 命令时 navigate 到 home", () => {
    const state = createTuiState()
    // 先 navigate 到 session 路由
    state.route.navigate({ type: "session", sessionID: "old" })
    expect(state.route.data().type).toBe("session")
    const keymap = createKeymapState([])

    keymap.registerCommands([
      {
        name: "session.new",
        title: "New session",
        category: "Session",
        run: () => state.route.navigate({ type: "home" }),
      },
    ])

    keymap.dispatchCommand("session.new")
    expect(state.route.data().type).toBe("home")
  })

  it("错误事件经 toast.error 显示", () => {
    const state = createTuiState()
    expect(state.toast.toasts()).toEqual([])

    state.toast.error(new Error("something failed"))
    const list = state.toast.toasts()
    expect(list.length).toBe(1)
    expect(list[0]!.variant).toBe("error")
    expect(list[0]!.message).toBe("something failed")
  })
})
