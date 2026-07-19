// tui-config-storage.test.ts — TuiConfig 持久化存储层独立测试 (Task P3-10)
//
// 验证:
// - getDefaultTuiConfigPath: 路径计算 (跨平台 os.homedir)
// - loadTuiConfig: 加载策略 (文件不存在 / 损坏 / 形状无效 / 成功)
// - saveTuiConfig: 写入策略 (创建父目录 / 仅数据字段 / 往返一致)
// - loadTuiConfig + saveTuiConfig round-trip

import { describe, it, expect, afterEach } from "bun:test"
import { Effect } from "effect"
import os from "node:os"
import path from "node:path"
import { promises as fs } from "node:fs"
import {
  getDefaultTuiConfigPath,
  loadTuiConfig,
  saveTuiConfig,
} from "../tui-config-storage"
import { DEFAULT_TUI_CONFIG } from "../components/context"

// ---------------------------------------------------------------------------
// 测试辅助: 临时文件 / 目录管理
// ---------------------------------------------------------------------------

const tempPaths: string[] = []

function makeTempConfigPath(): string {
  const p = path.join(
    os.tmpdir(),
    `codepilot-tui-storage-${Date.now()}-${Math.random().toString(36).slice(2)}.json`,
  )
  tempPaths.push(p)
  return p
}

/** 创建一个嵌套的临时路径 (父目录不存在, 用于测试 mkdir recursive). */
function makeTempNestedPath(): string {
  const base = path.join(
    os.tmpdir(),
    `codepilot-nested-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  )
  const p = path.join(base, "sub", "tui-config.json")
  tempPaths.push(p)
  tempPaths.push(path.dirname(p))
  tempPaths.push(base)
  return p
}

afterEach(async () => {
  while (tempPaths.length > 0) {
    const p = tempPaths.pop()!
    await fs.unlink(p).catch(() => {})
    await fs.rmdir(p).catch(() => {})
  }
})

// ---------------------------------------------------------------------------
// getDefaultTuiConfigPath
// ---------------------------------------------------------------------------

describe("getDefaultTuiConfigPath", () => {
  it("默认使用 os.homedir() 拼接 .codepilot/tui-config.json", () => {
    const result = getDefaultTuiConfigPath()
    const expected = path.join(os.homedir(), ".codepilot", "tui-config.json")
    expect(result).toBe(expected)
  })

  it("接受自定义 homeDir 参数", () => {
    const result = getDefaultTuiConfigPath("/custom/home")
    expect(result).toBe(path.join("/custom/home", ".codepilot", "tui-config.json"))
  })

  it("跨平台路径分隔 (Windows / Unix 均使用 path.join)", () => {
    const result = getDefaultTuiConfigPath("/root")
    // path.join 在 Windows 下用 \, Unix 下用 /
    expect(result).toContain(".codepilot")
    expect(result).toContain("tui-config.json")
  })
})

// ---------------------------------------------------------------------------
// loadTuiConfig
// ---------------------------------------------------------------------------

describe("loadTuiConfig", () => {
  it("文件不存在 (ENOENT) 静默返回默认配置", async () => {
    const configPath = makeTempConfigPath()
    const result = await Effect.runPromise(loadTuiConfig(configPath))
    expect(result.mouse).toBe(DEFAULT_TUI_CONFIG.mouse)
    expect(result.leader_timeout).toBe(DEFAULT_TUI_CONFIG.leader_timeout)
  })

  it("文件不存在时 keybinds.gather 函数保留 (来自默认配置)", async () => {
    const configPath = makeTempConfigPath()
    const result = await Effect.runPromise(loadTuiConfig(configPath))
    expect(typeof result.keybinds.gather).toBe("function")
    // 验证函数可用
    const gathered = result.keybinds.gather("test", ["cmd.a", "cmd.b"])
    expect(gathered.length).toBe(2)
    expect(gathered[0]!.command).toBe("cmd.a")
    expect(gathered[0]!.keys).toBe("<unbound>")
  })

  it("JSON 解析失败 返回默认配置", async () => {
    const configPath = makeTempConfigPath()
    await fs.writeFile(configPath, "{ this is not valid json !!!", "utf8")
    const result = await Effect.runPromise(loadTuiConfig(configPath))
    expect(result.mouse).toBe(DEFAULT_TUI_CONFIG.mouse)
    expect(result.leader_timeout).toBe(DEFAULT_TUI_CONFIG.leader_timeout)
  })

  it("形状无效 (mouse 不是 boolean) 返回默认配置", async () => {
    const configPath = makeTempConfigPath()
    await fs.writeFile(
      configPath,
      JSON.stringify({ mouse: "yes", leader_timeout: 750 }),
      "utf8",
    )
    const result = await Effect.runPromise(loadTuiConfig(configPath))
    expect(result.mouse).toBe(DEFAULT_TUI_CONFIG.mouse)
  })

  it("形状无效 (leader_timeout 不是 number) 返回默认配置", async () => {
    const configPath = makeTempConfigPath()
    await fs.writeFile(
      configPath,
      JSON.stringify({ mouse: true, leader_timeout: "fast" }),
      "utf8",
    )
    const result = await Effect.runPromise(loadTuiConfig(configPath))
    expect(result.leader_timeout).toBe(DEFAULT_TUI_CONFIG.leader_timeout)
  })

  it("形状无效 (null) 返回默认配置", async () => {
    const configPath = makeTempConfigPath()
    await fs.writeFile(configPath, "null", "utf8")
    const result = await Effect.runPromise(loadTuiConfig(configPath))
    expect(result.mouse).toBe(DEFAULT_TUI_CONFIG.mouse)
  })

  it("形状无效 (数组) 返回默认配置", async () => {
    const configPath = makeTempConfigPath()
    await fs.writeFile(configPath, "[]", "utf8")
    const result = await Effect.runPromise(loadTuiConfig(configPath))
    expect(result.mouse).toBe(DEFAULT_TUI_CONFIG.mouse)
  })

  it("有效配置 返回持久化数据 + 默认 keybinds 函数", async () => {
    const configPath = makeTempConfigPath()
    await fs.writeFile(
      configPath,
      JSON.stringify({ mouse: true, leader_timeout: 1000 }),
      "utf8",
    )
    const result = await Effect.runPromise(loadTuiConfig(configPath))
    expect(result.mouse).toBe(true)
    expect(result.leader_timeout).toBe(1000)
    // keybinds 函数始终来自默认配置
    expect(typeof result.keybinds.gather).toBe("function")
  })

  it("有效配置含额外字段 忽略额外字段", async () => {
    const configPath = makeTempConfigPath()
    await fs.writeFile(
      configPath,
      JSON.stringify({
        mouse: true,
        leader_timeout: 500,
        extraField: "should-be-ignored",
        anotherExtra: 42,
      }),
      "utf8",
    )
    const result = await Effect.runPromise(loadTuiConfig(configPath))
    expect(result.mouse).toBe(true)
    expect(result.leader_timeout).toBe(500)
  })

  it("错误通道为 never (所有失败均降级)", async () => {
    const configPath = makeTempConfigPath()
    await fs.writeFile(configPath, "corrupted", "utf8")
    // Effect.runPromise 不会 reject (错误通道为 never)
    const result = await Effect.runPromise(loadTuiConfig(configPath))
    expect(result).toBeDefined()
  })
})

// ---------------------------------------------------------------------------
// saveTuiConfig
// ---------------------------------------------------------------------------

describe("saveTuiConfig", () => {
  it("写入有效 JSON (仅 mouse + leader_timeout)", async () => {
    const configPath = makeTempConfigPath()
    await Effect.runPromise(
      saveTuiConfig(
        { ...DEFAULT_TUI_CONFIG, mouse: true, leader_timeout: 1000 },
        configPath,
      ),
    )
    const text = await fs.readFile(configPath, "utf8")
    const parsed = JSON.parse(text)
    expect(parsed.mouse).toBe(true)
    expect(parsed.leader_timeout).toBe(1000)
  })

  it("不写入 keybinds 函数字段", async () => {
    const configPath = makeTempConfigPath()
    await Effect.runPromise(
      saveTuiConfig({ ...DEFAULT_TUI_CONFIG }, configPath),
    )
    const text = await fs.readFile(configPath, "utf8")
    const parsed = JSON.parse(text)
    expect("keybinds" in parsed).toBe(false)
  })

  it("自动创建父目录 (recursive mkdir)", async () => {
    const configPath = makeTempNestedPath()
    await Effect.runPromise(
      saveTuiConfig({ ...DEFAULT_TUI_CONFIG, mouse: true }, configPath),
    )
    // 验证文件已创建
    const text = await fs.readFile(configPath, "utf8")
    const parsed = JSON.parse(text)
    expect(parsed.mouse).toBe(true)
  })

  it("错误通道为 never (写入失败不抛错)", async () => {
    // 使用一个非法路径 (在 Windows 上盘符无效; 在 Unix 上 /proc 不可写)
    // 为跨平台兼容, 使用一个确定不可写的路径: 父目录是文件
    const blockingFile = makeTempConfigPath()
    await fs.writeFile(blockingFile, "blocker", "utf8")
    // configPath 的父目录是一个已存在的文件 → mkdir 会失败
    const configPath = path.join(blockingFile, "tui-config.json")
    tempPaths.push(configPath)
    // Effect.runPromise 不会 reject (错误通道为 never)
    await Effect.runPromise(
      saveTuiConfig({ ...DEFAULT_TUI_CONFIG }, configPath),
    )
  })
})

// ---------------------------------------------------------------------------
// round-trip: saveTuiConfig → loadTuiConfig
// ---------------------------------------------------------------------------

describe("saveTuiConfig + loadTuiConfig round-trip", () => {
  it("保存后加载返回相同数据字段", async () => {
    const configPath = makeTempConfigPath()
    const original = { ...DEFAULT_TUI_CONFIG, mouse: true, leader_timeout: 1200 }
    await Effect.runPromise(saveTuiConfig(original, configPath))
    const loaded = await Effect.runPromise(loadTuiConfig(configPath))
    expect(loaded.mouse).toBe(true)
    expect(loaded.leader_timeout).toBe(1200)
  })

  it("round-trip 保留 keybinds 函数 (来自默认配置)", async () => {
    const configPath = makeTempConfigPath()
    await Effect.runPromise(
      saveTuiConfig({ ...DEFAULT_TUI_CONFIG, mouse: false }, configPath),
    )
    const loaded = await Effect.runPromise(loadTuiConfig(configPath))
    expect(typeof loaded.keybinds.gather).toBe("function")
    const gathered = loaded.keybinds.gather("name", ["cmd"])
    expect(gathered.length).toBe(1)
    expect(gathered[0]!.keys).toBe("<unbound>")
  })

  it("多次保存覆盖旧值", async () => {
    const configPath = makeTempConfigPath()
    await Effect.runPromise(
      saveTuiConfig({ ...DEFAULT_TUI_CONFIG, mouse: false, leader_timeout: 100 }, configPath),
    )
    await Effect.runPromise(
      saveTuiConfig({ ...DEFAULT_TUI_CONFIG, mouse: true, leader_timeout: 200 }, configPath),
    )
    const loaded = await Effect.runPromise(loadTuiConfig(configPath))
    expect(loaded.mouse).toBe(true)
    expect(loaded.leader_timeout).toBe(200)
  })
})
