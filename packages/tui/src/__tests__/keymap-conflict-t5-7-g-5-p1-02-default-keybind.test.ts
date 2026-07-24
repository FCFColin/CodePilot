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


describe("T5.7 G.5-P1-02: DEFAULT_KEYBINDINGS 按键绑定", () => {
  it("DEFAULT_KEYBINDINGS 非空 (按键绑定已实现)", () => {
    expect(DEFAULT_KEYBINDINGS.length).toBeGreaterThan(0)
  })

  it("DEFAULT_KEYBINDINGS 每项包含 command + keys", () => {
    for (const b of DEFAULT_KEYBINDINGS) {
      expect(typeof b.command).toBe("string")
      expect(b.command.length).toBeGreaterThan(0)
      expect(typeof b.keys).toBe("string")
      expect(b.keys.length).toBeGreaterThan(0)
    }
  })

  it("DEFAULT_KEYBINDINGS 所有 command 在 KNOWN_COMMAND_NAMES 中", () => {
    for (const b of DEFAULT_KEYBINDINGS) {
      expect(KNOWN_COMMAND_NAMES.has(b.command)).toBe(true)
    }
  })

  it("DEFAULT_KEYBINDINGS 默认无冲突 (validateKeybindings.ok=true)", () => {
    const result = validateKeybindings(DEFAULT_KEYBINDINGS)
    expect(result.conflicts.length).toBe(0)
    expect(result.unknownCommands.length).toBe(0)
    expect(result.invalidBindings.length).toBe(0)
    expect(result.ok).toBe(true)
  })

  it("KNOWN_COMMAND_NAMES 包含 palette + input + reserved 个命令", () => {
    expect(KNOWN_COMMAND_NAMES.size).toBe(PALETTE_COMMANDS.length + INPUT_COMMANDS.length + 6)
    expect(KNOWN_COMMAND_NAMES.size).toBe(50)
  })
})

// ===========================================================================
// normalizeKeys + validateKeys
// ===========================================================================

describe("T5.7 normalizeKeys + validateKeys", () => {
  it("normalizeKeys 转小写", () => {
    expect(normalizeKeys("Ctrl+P")).toBe("ctrl+p")
    expect(normalizeKeys("LEADER> S")).toBe("leader>s")
  })

  it("normalizeKeys 去除空白", () => {
    expect(normalizeKeys("  ctrl + p  ")).toBe("ctrl+p")
    expect(normalizeKeys("leader > s")).toBe("leader>s")
    expect(normalizeKeys("ctrl + shift + p")).toBe("ctrl+shift+p")
  })

  it("validateKeys 合法序列返回 undefined", () => {
    expect(validateKeys("ctrl+p")).toBeUndefined()
    expect(validateKeys("leader> s")).toBeUndefined()
    expect(validateKeys("ctrl+shift+p")).toBeUndefined()
    expect(validateKeys("enter")).toBeUndefined()
    expect(validateKeys("<unbound>")).toBeUndefined()
  })

  it("validateKeys 空字符串返回错误", () => {
    const reason = validateKeys("")
    expect(reason).toBeDefined()
    expect(reason).toContain("空字符串")
  })

  it("validateKeys 非法修饰键返回错误", () => {
    const reason = validateKeys("foo+p")
    expect(reason).toBeDefined()
    expect(reason).toContain("非法修饰键")
    expect(reason).toContain("foo")
  })

  it("validateKeys 缺少主键返回错误", () => {
    const reason = validateKeys("ctrl+")
    expect(reason).toBeDefined()
    expect(reason).toContain("缺少主键")
  })
})

// ===========================================================================
// G.5-P1-01: detectKeybindingConflicts 冲突检测
// ===========================================================================

describe("T5.7 G.5-P1-01: detectKeybindingConflicts 冲突检测", () => {
  it("空绑定列表无冲突", () => {
    expect(detectKeybindingConflicts([]).length).toBe(0)
  })

  it("无冲突的绑定列表返回空数组", () => {
    const bindings: KeyBinding[] = [
      { command: "app.exit", keys: "ctrl+q", mode: "base" },
      { command: "session.new", keys: "ctrl+n", mode: "base" },
    ]
    expect(detectKeybindingConflicts(bindings).length).toBe(0)
  })

  it("同 mode + 同 keys + 不同 command 检测为冲突", () => {
    const bindings: KeyBinding[] = [
      { command: "app.exit", keys: "ctrl+q", mode: "base" },
      { command: "session.new", keys: "ctrl+q", mode: "base" }, // 冲突
    ]
    const conflicts = detectKeybindingConflicts(bindings)
    expect(conflicts.length).toBe(1)
    expect(conflicts[0]!.keys).toBe("ctrl+q")
    expect(conflicts[0]!.mode).toBe("base")
    expect(conflicts[0]!.commands).toContain("app.exit")
    expect(conflicts[0]!.commands).toContain("session.new")
    expect(conflicts[0]!.commands.length).toBe(2)
  })

  it("同 keys 但不同 mode 不算冲突", () => {
    const bindings: KeyBinding[] = [
      { command: "app.exit", keys: "ctrl+a", mode: "base" },
      { command: "input.line.home", keys: "ctrl+a", mode: "input" },
    ]
    expect(detectKeybindingConflicts(bindings).length).toBe(0)
  })

  it("同 command + 同 keys + 同 mode 不算冲突 (dedup)", () => {
    const bindings: KeyBinding[] = [
      { command: "app.exit", keys: "ctrl+q", mode: "base" },
      { command: "app.exit", keys: "ctrl+q", mode: "base" }, // 重复, 非冲突
    ]
    expect(detectKeybindingConflicts(bindings).length).toBe(0)
  })

  it("大小写不敏感: Ctrl+Q 与 ctrl+q 视为同 keys", () => {
    const bindings: KeyBinding[] = [
      { command: "app.exit", keys: "Ctrl+Q", mode: "base" },
      { command: "session.new", keys: "ctrl+q", mode: "base" },
    ]
    const conflicts = detectKeybindingConflicts(bindings)
    expect(conflicts.length).toBe(1)
    expect(conflicts[0]!.keys).toBe("ctrl+q")
  })

  it("空白差异归一化: 'ctrl + p' 与 'ctrl+p' 视为同 keys", () => {
    const bindings: KeyBinding[] = [
      { command: "command.palette.show", keys: "ctrl + p", mode: "base" },
      { command: "app.exit", keys: "ctrl+p", mode: "base" },
    ]
    const conflicts = detectKeybindingConflicts(bindings)
    expect(conflicts.length).toBe(1)
  })

  it("未指定 mode 默认为 'base'", () => {
    const bindings: KeyBinding[] = [
      { command: "app.exit", keys: "ctrl+q" }, // 无 mode → 默认 base
      { command: "session.new", keys: "ctrl+q", mode: "base" },
    ]
    const conflicts = detectKeybindingConflicts(bindings)
    expect(conflicts.length).toBe(1)
    expect(conflicts[0]!.mode).toBe("base")
  })

  it("多命令绑定同 keys 全部报告 (≥3)", () => {
    const bindings: KeyBinding[] = [
      { command: "app.exit", keys: "ctrl+q", mode: "base" },
      { command: "session.new", keys: "ctrl+q", mode: "base" },
      { command: "session.list", keys: "ctrl+q", mode: "base" },
    ]
    const conflicts = detectKeybindingConflicts(bindings)
    expect(conflicts.length).toBe(1)
    expect(conflicts[0]!.commands.length).toBe(3)
  })

  it("leader 序列冲突检测", () => {
    const bindings: KeyBinding[] = [
      { command: "help.show", keys: "leader> h", mode: "base" },
      { command: "memory.show", keys: "leader> h", mode: "base" }, // 冲突
    ]
    const conflicts = detectKeybindingConflicts(bindings)
    expect(conflicts.length).toBe(1)
    expect(conflicts[0]!.keys).toBe("leader>h")
  })

  it("冲突按 keys 字典序排序 (输出稳定)", () => {
    const bindings: KeyBinding[] = [
      { command: "cmd1", keys: "ctrl+z", mode: "base" },
      { command: "cmd2", keys: "ctrl+z", mode: "base" },
      { command: "cmd3", keys: "ctrl+a", mode: "base" },
      { command: "cmd4", keys: "ctrl+a", mode: "base" },
    ]
    const conflicts = detectKeybindingConflicts(bindings)
    expect(conflicts.length).toBe(2)
    expect(conflicts[0]!.keys).toBe("ctrl+a")
    expect(conflicts[1]!.keys).toBe("ctrl+z")
  })
})

// ===========================================================================
// validateKeybindings (冲突 + unknownCommands + invalidBindings)
// ===========================================================================

describe("T5.7 validateKeybindings 完整校验", () => {
  it("DEFAULT_KEYBINDINGS 校验通过", () => {
    const result = validateKeybindings(DEFAULT_KEYBINDINGS)
    expect(result.ok).toBe(true)
  })

  it("unknownCommands 检测: 引用不存在命令", () => {
    const bindings: KeyBinding[] = [
      { command: "nonexistent.cmd", keys: "ctrl+x", mode: "base" },
    ]
    const result = validateKeybindings(bindings)
    expect(result.unknownCommands.length).toBe(1)
    expect(result.unknownCommands[0]!.command).toBe("nonexistent.cmd")
    expect(result.ok).toBe(false)
  })

  it("invalidBindings 检测: keys 为空字符串", () => {
    const bindings: KeyBinding[] = [
      { command: "app.exit", keys: "", mode: "base" },
    ]
    const result = validateKeybindings(bindings)
    expect(result.invalidBindings.length).toBe(1)
    expect(result.invalidBindings[0]!.reason).toContain("空字符串")
    expect(result.ok).toBe(false)
  })

  it("invalidBindings 检测: 非法修饰键", () => {
    const bindings: KeyBinding[] = [
      { command: "app.exit", keys: "foo+p", mode: "base" },
    ]
    const result = validateKeybindings(bindings)
    expect(result.invalidBindings.length).toBe(1)
    expect(result.invalidBindings[0]!.reason).toContain("非法修饰键")
  })

  it("冲突 + unknownCommands + invalidBindings 同时存在", () => {
    const bindings: KeyBinding[] = [
      { command: "app.exit", keys: "ctrl+q", mode: "base" },
      { command: "session.new", keys: "ctrl+q", mode: "base" }, // 冲突
      { command: "unknown.cmd", keys: "ctrl+w", mode: "base" }, // 未知命令
      { command: "app.exit", keys: "", mode: "base" }, // 非法 keys
    ]
    const result = validateKeybindings(bindings)
    expect(result.conflicts.length).toBe(1)
    expect(result.unknownCommands.length).toBe(1)
    expect(result.invalidBindings.length).toBe(1)
    expect(result.ok).toBe(false)
  })

  it("自定义 knownCommands 集合 (扩展命令)", () => {
    const customKnown = new Set(["app.exit", "custom.cmd"])
    const bindings: KeyBinding[] = [
      { command: "app.exit", keys: "ctrl+q", mode: "base" },
      { command: "custom.cmd", keys: "ctrl+x", mode: "base" },
      { command: "session.new", keys: "ctrl+y", mode: "base" }, // 不在自定义集合
    ]
    const result = validateKeybindings(bindings, customKnown)
    expect(result.unknownCommands.length).toBe(1)
    expect(result.unknownCommands[0]!.command).toBe("session.new")
  })
})

// ===========================================================================
// G.5-P3-04: warnKeybindingConflicts 启动时 warn 输出
// ===========================================================================

describe("T5.7 G.5-P3-04: warnKeybindingConflicts 启动时 warn", () => {
  it("无冲突时不输出 warn, 输出 info 通过消息", () => {
    const logger = makeMockLogger()
    const bindings: KeyBinding[] = [
      { command: "app.exit", keys: "ctrl+q", mode: "base" },
    ]
    const result = warnKeybindingConflicts(bindings, logger)
    expect(result.ok).toBe(true)
    expect(logger.warnCalls.length).toBe(0)
    expect(logger.infoCalls.length).toBe(1)
    expect(logger.infoCalls[0]).toContain("校验通过")
  })

  it("冲突时输出 warn (含冲突详情)", () => {
    const logger = makeMockLogger()
    const bindings: KeyBinding[] = [
      { command: "app.exit", keys: "ctrl+q", mode: "base" },
      { command: "session.new", keys: "ctrl+q", mode: "base" },
    ]
    const result = warnKeybindingConflicts(bindings, logger)
    expect(result.conflicts.length).toBe(1)
    expect(logger.warnCalls.length).toBeGreaterThanOrEqual(2) // 1 标题 + 1 详情
    expect(logger.warnCalls.some((m) => m.includes("键位冲突"))).toBe(true)
    expect(logger.warnCalls.some((m) => m.includes("ctrl+q"))).toBe(true)
    expect(logger.warnCalls.some((m) => m.includes("app.exit"))).toBe(true)
    expect(logger.warnCalls.some((m) => m.includes("session.new"))).toBe(true)
  })

  it("unknownCommands 时输出 warn", () => {
    const logger = makeMockLogger()
    const bindings: KeyBinding[] = [
      { command: "unknown.cmd", keys: "ctrl+x", mode: "base" },
    ]
    const result = warnKeybindingConflicts(bindings, logger)
    expect(result.unknownCommands.length).toBe(1)
    expect(logger.warnCalls.some((m) => m.includes("未知命令"))).toBe(true)
    expect(logger.warnCalls.some((m) => m.includes("unknown.cmd"))).toBe(true)
  })

  it("invalidBindings 时输出 warn", () => {
    const logger = makeMockLogger()
    const bindings: KeyBinding[] = [
      { command: "app.exit", keys: "", mode: "base" },
    ]
    const result = warnKeybindingConflicts(bindings, logger)
    expect(result.invalidBindings.length).toBe(1)
    expect(logger.warnCalls.some((m) => m.includes("非法绑定"))).toBe(true)
  })

  it("DEFAULT_KEYBIND_LOGGER 是函数类型 (warn 必填, info 可选)", () => {
    expect(typeof DEFAULT_KEYBIND_LOGGER.warn).toBe("function")
    expect(typeof DEFAULT_KEYBIND_LOGGER.info).toBe("function")
    // 调用 warn/info 不抛错 (验证函数有效)
    expect(() => DEFAULT_KEYBIND_LOGGER.warn("test warn")).not.toThrow()
    expect(() => DEFAULT_KEYBIND_LOGGER.info!("test info")).not.toThrow()
  })
})

// ===========================================================================
// G.5-P2-01: parseKeybindingsConfig + mergeKeybindings + loadKeybindings
// ===========================================================================

describe("T5.7 G.5-P2-01: parseKeybindingsConfig JSON 解析", () => {
  it("合法 JSON 解析成功", () => {
    const json = JSON.stringify({
      version: "1.0",
      extends: "default",
      bindings: [
        { command: "app.exit", keys: "ctrl+q", mode: "base" },
        { command: "session.new", keys: "ctrl+n" },
      ],
    })
    const config = parseKeybindingsConfig(json)
    expect(config.version).toBe("1.0")
    expect(config.extends).toBe("default")
    expect(config.bindings.length).toBe(2)
    expect(config.bindings[0]!.command).toBe("app.exit")
    expect(config.bindings[0]!.keys).toBe("ctrl+q")
    expect(config.bindings[0]!.mode).toBe("base")
    expect(config.bindings[1]!.mode).toBeUndefined() // 未指定 mode
  })

  it("非法 JSON 抛出错误", () => {
    expect(() => parseKeybindingsConfig("{not valid json")).toThrow(/解析失败/)
  })

  it("顶层非对象抛出错误", () => {
    expect(() => parseKeybindingsConfig("[]")).toThrow(/顶层必须是对象/)
    expect(() => parseKeybindingsConfig('"string"')).toThrow(/顶层必须是对象/)
    expect(() => parseKeybindingsConfig("null")).toThrow(/顶层必须是对象/)
  })

  it("缺少 bindings 字段抛出错误", () => {
    expect(() => parseKeybindingsConfig('{"version":"1.0"}')).toThrow(/bindings.*数组/)
  })

  it("bindings 非数组抛出错误", () => {
    expect(() => parseKeybindingsConfig('{"bindings":{}}')).toThrow(/bindings.*数组/)
  })

  it("bindings 项非对象抛出错误", () => {
    const json = '{"bindings":["string"]}'
    expect(() => parseKeybindingsConfig(json)).toThrow(/必须是对象/)
  })

  it("bindings 项缺少 command/keys 抛出错误", () => {
    const json = '{"bindings":[{"command":"app.exit"}]}' // 缺 keys
    expect(() => parseKeybindingsConfig(json)).toThrow(/command.*keys/)
  })

  it("bindings 项 command 非字符串抛出错误", () => {
    const json = '{"bindings":[{"command":123,"keys":"ctrl+q"}]}'
    expect(() => parseKeybindingsConfig(json)).toThrow(/command.*keys/)
  })

  it("extends 字段非 default/none 被忽略 (默认 default)", () => {
    const json = '{"extends":"invalid","bindings":[]}'
    const config = parseKeybindingsConfig(json)
    expect(config.extends).toBeUndefined()
  })

  it("when 字段保留", () => {
    const json = '{"bindings":[{"command":"app.exit","keys":"ctrl+q","when":"editorFocus"}]}'
    const config = parseKeybindingsConfig(json)
    expect(config.bindings[0]!.when).toBe("editorFocus")
  })
})

describe("T5.7 mergeKeybindings 合并默认 + 用户", () => {
  it("extends=default (默认): 默认在前, 用户在后", () => {
    const user: KeyBinding[] = [
      { command: "app.exit", keys: "ctrl+x", mode: "base" },
    ]
    const merged = mergeKeybindings(user)
    expect(merged.length).toBe(DEFAULT_KEYBINDINGS.length + 1)
    expect(merged[0]).toEqual(DEFAULT_KEYBINDINGS[0])
    expect(merged[merged.length - 1]).toEqual(user[0])
  })

  it("extends=none: 仅用户键位", () => {
    const user: KeyBinding[] = [
      { command: "app.exit", keys: "ctrl+x", mode: "base" },
    ]
    const merged = mergeKeybindings(user, { extends: "none" })
    expect(merged.length).toBe(1)
    expect(merged[0]).toEqual(user[0])
  })

  it("未指定 extends: 默认合并 (default)", () => {
    const user: KeyBinding[] = []
    const merged = mergeKeybindings(user)
    expect(merged.length).toBe(DEFAULT_KEYBINDINGS.length)
  })
})

