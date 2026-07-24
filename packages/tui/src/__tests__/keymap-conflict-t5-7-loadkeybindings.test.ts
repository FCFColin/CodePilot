// keymap-conflict.test.ts - T5.7 (audit-v2 #26) 键位映射 + 冲突检测单测
// 覆盖:
// - G.5-P1-01: detectKeybindingConflicts 冲突检测
// - G.5-P1-02: DEFAULT_KEYBINDINGS 实际按键绑定
// - G.5-P2-01: loadKeybindings 用户自定义键位
// - G.5-P3-04: useBindings 消费 bindings 字段 + 启动时 warn
//
// 测试设计原则:
// - 纯函数测试 (不依赖 TTY / SolidJS 渲染)
// - 注入 mock logger 收集 warn 调用, 验证启动时输出
// - 注入 mock fs 测试 loadKeybindings 文件加载路径

import { describe, it, expect } from "bun:test"
import {
  DEFAULT_KEYBINDINGS,
  KNOWN_COMMAND_NAMES,
  PALETTE_COMMANDS,
  INPUT_COMMANDS,
  normalizeKeys,
  validateKeys,
  detectKeybindingConflicts,
  validateKeybindings,
  warnKeybindingConflicts,
  parseKeybindingsConfig,
  mergeKeybindings,
  loadKeybindings,
  useBindings,
  createKeymapState,
  DEFAULT_KEYBIND_LOGGER,
  type KeyBinding,
  type Logger,
} from "../keymap"

// ---------------------------------------------------------------------------
// 工具: 构造 mock logger, 收集 warn/info 调用
// ---------------------------------------------------------------------------

function makeMockLogger(): Logger & { warnCalls: string[]; infoCalls: string[] } {
  const warnCalls: string[] = []
  const infoCalls: string[] = []
  return {
    warn: (msg: string) => {
      warnCalls.push(msg)
    },
    info: (msg: string) => {
      infoCalls.push(msg)
    },
    warnCalls,
    infoCalls,
  }
}

// ===========================================================================
// G.5-P1-02: DEFAULT_KEYBINDINGS 实际按键绑定 (非空 + 命令名合法)
// ===========================================================================


describe("T5.7 loadKeybindings 文件加载", () => {
  it("文件不存在返回 null", () => {
    const mockFs = {
      existsSync: (_p: string) => false,
      readFileSync: (_p: string) => {
        throw new Error("should not be called")
      },
    }
    const result = loadKeybindings("/nonexistent/path.json", mockFs)
    expect(result).toBeNull()
  })

  it("文件存在 + extends=default: 返回合并后的绑定 (默认 + 用户)", () => {
    const json = JSON.stringify({
      version: "1.0",
      extends: "default",
      bindings: [{ command: "app.exit", keys: "ctrl+x", mode: "base" }],
    })
    const mockFs = {
      existsSync: (_p: string) => true,
      readFileSync: (_p: string) => json,
    }
    const result = loadKeybindings("/fake/path.json", mockFs)
    expect(result).not.toBeNull()
    expect(result!.length).toBe(DEFAULT_KEYBINDINGS.length + 1)
  })

  it("文件存在 + extends=none: 仅返回用户绑定", () => {
    const json = JSON.stringify({
      extends: "none",
      bindings: [{ command: "app.exit", keys: "ctrl+x", mode: "base" }],
    })
    const mockFs = {
      existsSync: (_p: string) => true,
      readFileSync: (_p: string) => json,
    }
    const result = loadKeybindings("/fake/path.json", mockFs)
    expect(result).not.toBeNull()
    expect(result!.length).toBe(1)
    expect(result![0]!.command).toBe("app.exit")
  })

  it("文件解析失败抛出 Error", () => {
    const mockFs = {
      existsSync: (_p: string) => true,
      readFileSync: (_p: string) => "{invalid json",
    }
    expect(() => loadKeybindings("/fake/path.json", mockFs)).toThrow(/解析失败/)
  })

  it("默认路径 ~/.codepilot/keybindings.json (无 filePath 参数)", () => {
    let capturedPath = ""
    const mockFs = {
      existsSync: (p: string) => {
        capturedPath = p
        return false
      },
      readFileSync: (_p: string) => "",
    }
    loadKeybindings(undefined, mockFs)
    expect(capturedPath).toContain(".codepilot")
    expect(capturedPath).toContain("keybindings.json")
  })
})

// ===========================================================================
// G.5-P3-04: useBindings 消费 bindings 字段
// ===========================================================================

describe("T5.7 G.5-P3-04: useBindings 消费 bindings 字段", () => {
  it("传入 bindings 时调用 warnKeybindingConflicts (无冲突时)", () => {
    const logger = makeMockLogger()
    const keymap = createKeymapState()
    const unregister = useBindings(
      keymap,
      () => ({
        bindings: [{ command: "app.exit", keys: "ctrl+q" }],
      }),
      { logger },
    )
    expect(logger.infoCalls.length).toBe(1)
    expect(logger.infoCalls[0]).toContain("校验通过")
    unregister()
  })

  it("传入 bindings 时检测冲突并 warn", () => {
    const logger = makeMockLogger()
    const keymap = createKeymapState()
    const unregister = useBindings(
      keymap,
      () => ({
        mode: "base",
        bindings: [
          { command: "app.exit", keys: "ctrl+q" },
          { command: "session.new", keys: "ctrl+q" }, // 冲突
        ],
      }),
      { logger },
    )
    expect(logger.warnCalls.some((m) => m.includes("键位冲突"))).toBe(true)
    expect(logger.warnCalls.some((m) => m.includes("ctrl+q"))).toBe(true)
    unregister()
  })

  it("传入 bindings 时检测 unknownCommands", () => {
    const logger = makeMockLogger()
    const keymap = createKeymapState()
    const unregister = useBindings(
      keymap,
      () => ({
        bindings: [{ command: "nonexistent.cmd", keys: "ctrl+x" }],
      }),
      { logger },
    )
    expect(logger.warnCalls.some((m) => m.includes("未知命令"))).toBe(true)
    unregister()
  })

  it("未传 bindings 时不调用 warn/info", () => {
    const logger = makeMockLogger()
    const keymap = createKeymapState()
    const unregister = useBindings(
      keymap,
      () => ({
        commands: [{ name: "test.cmd", title: "Test", category: "System", run: () => {} }],
      }),
      { logger },
    )
    expect(logger.warnCalls.length).toBe(0)
    expect(logger.infoCalls.length).toBe(0)
    expect(keymap.commands().some((c) => c.name === "test.cmd")).toBe(true)
    unregister()
  })

  it("传入 commands + bindings 同时处理 (注册命令 + 扫描冲突)", () => {
    const logger = makeMockLogger()
    const keymap = createKeymapState()
    let cmdCalled = false
    const unregister = useBindings(
      keymap,
      () => ({
        commands: [{ name: "custom.cmd", title: "Custom", category: "System", run: () => { cmdCalled = true } }],
        bindings: [{ command: "custom.cmd", keys: "ctrl+x" }],
      }),
      { logger },
    )
    // 命令已注册
    expect(keymap.commands().some((c) => c.name === "custom.cmd")).toBe(true)
    // 冲突扫描通过 (custom.cmd 在 KNOWN_COMMAND_NAMES 中? 否, 但 keys 合法无冲突)
    // custom.cmd 不在 KNOWN_COMMAND_NAMES → unknownCommands warn
    expect(logger.warnCalls.some((m) => m.includes("未知命令"))).toBe(true)
    // 调用命令
    keymap.dispatchCommand("custom.cmd")
    expect(cmdCalled).toBe(true)
    unregister()
  })

  it("spec.mode 注入到 bindings (统一 mode)", () => {
    const logger = makeMockLogger()
    const keymap = createKeymapState()
    const unregister = useBindings(
      keymap,
      () => ({
        mode: "dialog",
        bindings: [
          { command: "app.exit", keys: "ctrl+q" },
          { command: "session.new", keys: "ctrl+q" }, // 同 mode=dialog 冲突
        ],
      }),
      { logger },
    )
    // 同 mode=dialog + 同 keys=ctrl+q → 冲突
    expect(logger.warnCalls.some((m) => m.includes("键位冲突"))).toBe(true)
    expect(logger.warnCalls.some((m) => m.includes('"dialog"'))).toBe(true)
    unregister()
  })
})

// ===========================================================================
// 端到端: DEFAULT_KEYBINDINGS + 自定义用户覆盖场景
// ===========================================================================

describe("T5.7 端到端: 用户自定义键位场景", () => {
  it("场景 1: 用户覆盖 ctrl+p 从 command.palette.show 改为 session.history", () => {
    // 用户希望通过 ctrl+p 触发 session.history (而非默认的 command.palette.show)
    // 用户配置 extends=default, 显式添加新绑定; 但默认仍含 ctrl+p → command.palette.show
    // 结果: 冲突检测应报告 ctrl+p 在 base mode 被 2 个命令绑定
    const user: KeyBinding[] = [
      { command: "session.history", keys: "ctrl+p", mode: "base" },
    ]
    const merged = mergeKeybindings(user) // 默认 + 用户
    const conflicts = detectKeybindingConflicts(merged)
    const ctrlPConflict = conflicts.find((c) => c.keys === "ctrl+p" && c.mode === "base")
    expect(ctrlPConflict).toBeDefined()
    expect(ctrlPConflict!.commands).toContain("command.palette.show")
    expect(ctrlPConflict!.commands).toContain("session.history")
  })

  it("场景 2: 用户用 extends=none 完全替换默认键位 (无冲突)", () => {
    const user: KeyBinding[] = [
      { command: "app.exit", keys: "ctrl+q", mode: "base" },
      { command: "session.new", keys: "ctrl+n", mode: "base" },
      { command: "command.palette.show", keys: "ctrl+p", mode: "base" },
    ]
    const merged = mergeKeybindings(user, { extends: "none" })
    const result = validateKeybindings(merged)
    expect(result.ok).toBe(true)
  })

  it("场景 3: 用户配置加载 + 校验 + warn 端到端", () => {
    // 模拟用户配置文件含一个冲突
    const userJson = JSON.stringify({
      version: "1.0",
      extends: "default",
      bindings: [
        { command: "app.exit", keys: "ctrl+p", mode: "base" }, // 与默认 command.palette.show 冲突
      ],
    })
    const mockFs = {
      existsSync: (_p: string) => true,
      readFileSync: (_p: string) => userJson,
    }
    const logger = makeMockLogger()
    const loaded = loadKeybindings("/fake.json", mockFs)
    expect(loaded).not.toBeNull()
    const result = warnKeybindingConflicts(loaded!, logger)
    expect(result.conflicts.length).toBeGreaterThanOrEqual(1)
    expect(logger.warnCalls.some((m) => m.includes("键位冲突"))).toBe(true)
  })

  it("场景 4: DEFAULT_KEYBINDINGS 中 ctrl+a 在 base/input 两模式均存在 (跨模式不冲突)", () => {
    // base 模式: ctrl+a → agent.list
    // input 模式: ctrl+a → input.line.home
    // 这不算冲突 (不同 mode)
    const ctrlABindings = DEFAULT_KEYBINDINGS.filter((b) => normalizeKeys(b.keys) === "ctrl+a")
    expect(ctrlABindings.length).toBe(2)
    const baseBinding = ctrlABindings.find((b) => b.mode === "base")
    const inputBinding = ctrlABindings.find((b) => b.mode === "input")
    expect(baseBinding).toBeDefined()
    expect(inputBinding).toBeDefined()
    expect(baseBinding!.command).toBe("agent.list")
    expect(inputBinding!.command).toBe("input.line.home")
    // 整体 DEFAULT_KEYBINDINGS 无冲突
    expect(detectKeybindingConflicts(DEFAULT_KEYBINDINGS).length).toBe(0)
  })
})

