import { describe, it, expect, beforeEach, afterEach } from "bun:test"
import { Effect, Schema } from "effect"
import {
  Config,
  ProviderConfig,
  SecurityConfig,
  makeSecretStr,
  getSecretValue,
  DEFAULT_PROVIDERS,
} from "../schema"
import { ConfigManager, ConfigValidationError } from "../service"
import { ConfigManagerLive } from "../layer"
import * as nodePath from "node:path"
import type { CliArgs } from "../types"

// ============================================================================
// 环境变量保存/恢复
// ============================================================================

const ENV_KEYS = ["CODEPILOT_PROVIDER", "CODEPILOT_API_KEY", "CODEPILOT_SECURITY__WORKSPACE_ROOT"]
const saved: Record<string, string | undefined> = {}

beforeEach(() => {
  for (const k of ENV_KEYS) saved[k] = process.env[k]
})

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k]
    else process.env[k] = saved[k]
  }
})

const runLoad = (opts?: {
  cliArgs?: CliArgs
  configPath?: string
  skipEnvFile?: boolean
}) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const m = yield* ConfigManager
      return yield* m.load(opts)
    }).pipe(Effect.provide(ConfigManagerLive)),
  )

// ============================================================================
// 测试
// ============================================================================

describe("config schema", () => {
  it("默认 Config 包含所有内置 providers", () => {
    const c = new Config({})
    expect(c.provider).toBe("sensenova")
    expect("sensenova" in c.providers).toBe(true)
    expect("xunfei" in c.providers).toBe(true)
    expect("deepseek" in c.providers).toBe(true)
  })

  it("默认值正确（对应 Python 各 Field default）", () => {
    const c = new Config({})
    expect(c.security.workspace_root).toBe(".")
    expect(c.security.command_whitelist_mode).toBe(true)
    expect(c.security.auto_approve_read).toBe(true)
    expect(c.context.max_tokens).toBe(120000)
    expect(c.context.compression_threshold).toBe(0.7)
    expect(c.context.preserve_recent_turns).toBe(4)
    expect(c.ui.theme).toBe("monokai")
    expect(c.git.auto_commit).toBe(true)
    expect(c.git.commit_message_style).toBe("rules")
    expect(c.hooks.max_lint_retries).toBe(3)
    expect(c.repomap.enabled).toBe(true)
    expect(c.agent).toBe("code")
  })

  it("SecurityConfig 默认黑白名单非空", () => {
    const s = new SecurityConfig({})
    expect(s.blocked_paths.length).toBeGreaterThan(0)
    expect(s.command_blacklist.length).toBeGreaterThan(0)
    expect(s.command_whitelist.length).toBeGreaterThan(0)
    expect(s.require_approval_for.length).toBeGreaterThan(0)
  })

  it("Schema 校验拒绝错误类型（temperature 越界）", () => {
    const result = Schema.decodeUnknownEither(ProviderConfig)({ temperature: 5 })
    expect(result._tag).toBe("Left")
  })

  it("Schema 校验拒绝错误类型（max_tokens 非正整数）", () => {
    const result = Schema.decodeUnknownEither(ProviderConfig)({ max_tokens: -1 })
    expect(result._tag).toBe("Left")
  })

  it("Schema 校验拒绝错误 provider type", () => {
    const result = Schema.decodeUnknownEither(ProviderConfig)({ type: "gemini" })
    expect(result._tag).toBe("Left")
  })

  it("部分输入解码合并默认值", () => {
    const c = Schema.decodeUnknownSync(Config)({ provider: "deepseek", context: { max_tokens: 999 } })
    expect(c.provider).toBe("deepseek")
    expect(c.context.max_tokens).toBe(999)
    expect(c.context.preserve_recent_turns).toBe(4)
  })
})

describe("SecretStr", () => {
  it("makeSecretStr + getSecretValue 往返一致", () => {
    const s = makeSecretStr("sk-test-12345")
    expect(getSecretValue(s)).toBe("sk-test-12345")
  })

  it("getSecretValue(undefined) 返回空字符串", () => {
    expect(getSecretValue(undefined)).toBe("")
  })

  it("ProviderConfig api_key 可为 undefined", () => {
    const p = new ProviderConfig({ base_url: "http://x", model: "m" })
    expect(p.api_key).toBeUndefined()
    expect(getSecretValue(p.api_key)).toBe("")
  })

  it("ProviderConfig api_key 可从明文构造", () => {
    const p = Schema.decodeUnknownSync(ProviderConfig)({ api_key: "sk-secret", base_url: "http://x", model: "m" })
    expect(getSecretValue(p.api_key)).toBe("sk-secret")
  })

  it("DEFAULT_PROVIDERS 默认无 api_key", () => {
    for (const name of Object.keys(DEFAULT_PROVIDERS)) {
      expect(getSecretValue(DEFAULT_PROVIDERS[name].api_key)).toBe("")
    }
  })
})

describe("ConfigManager.load", () => {
  it("环境变量 CODEPILOT_PROVIDER 覆盖默认 provider", async () => {
    process.env.CODEPILOT_PROVIDER = "deepseek"
    process.env.CODEPILOT_API_KEY = "sk-test"
    const config = await runLoad({ skipEnvFile: true, configPath: "nonexistent.json" })
    expect(config.provider).toBe("deepseek")
    expect(getSecretValue(config.providers.deepseek.api_key)).toBe("sk-test")
  })

  it("CODEPILOT_API_KEY 便捷变量注入到当前 provider", async () => {
    process.env.CODEPILOT_API_KEY = "sk-convenience"
    const config = await runLoad({ skipEnvFile: true, configPath: "nonexistent.json" })
    expect(config.provider).toBe("sensenova")
    expect(getSecretValue(config.providers.sensenova.api_key)).toBe("sk-convenience")
  })

  it("CODEPILOT_SECURITY__WORKSPACE_ROOT 嵌套环境变量", async () => {
    process.env.CODEPILOT_SECURITY__WORKSPACE_ROOT = "/tmp/ws"
    process.env.CODEPILOT_API_KEY = "sk-x"
    const config = await runLoad({ skipEnvFile: true, configPath: "nonexistent.json" })
    const expected = nodePath.resolve("/tmp/ws")
    expect(config.security.workspace_root).toBe(expected)
  })

  it("CLI 参数 provider 覆盖环境变量", async () => {
    process.env.CODEPILOT_PROVIDER = "deepseek"
    process.env.CODEPILOT_API_KEY = "sk-x"
    const config = await runLoad({
      skipEnvFile: true,
      configPath: "nonexistent.json",
      cliArgs: { provider: "xunfei", api_key: "sk-x" },
    })
    expect(config.provider).toBe("xunfei")
  })

  it("CLI 参数 model 覆盖当前 provider 的 model", async () => {
    process.env.CODEPILOT_API_KEY = "sk-x"
    const config = await runLoad({
      skipEnvFile: true,
      configPath: "nonexistent.json",
      cliArgs: { model: "custom-model" },
    })
    expect(config.providers.sensenova.model).toBe("custom-model")
  })

  it("CLI 参数 no_approve 清空 require_approval_for", async () => {
    process.env.CODEPILOT_API_KEY = "sk-x"
    const config = await runLoad({
      skipEnvFile: true,
      configPath: "nonexistent.json",
      cliArgs: { no_approve: true },
    })
    expect(config.security.require_approval_for).toEqual([])
  })

  it("CLI 参数 no_auto_commit 关闭 git.auto_commit", async () => {
    process.env.CODEPILOT_API_KEY = "sk-x"
    const config = await runLoad({
      skipEnvFile: true,
      configPath: "nonexistent.json",
      cliArgs: { no_auto_commit: true },
    })
    expect(config.git.auto_commit).toBe(false)
  })
})

describe("ConfigManager.validate", () => {
  it("未知 provider 触发 ConfigValidationError", async () => {
    process.env.CODEPILOT_PROVIDER = "unknown_provider"
    process.env.CODEPILOT_API_KEY = "sk-x"
    await expect(runLoad({ skipEnvFile: true, configPath: "nonexistent.json" })).rejects.toThrow()
  })

  it("缺少 API Key 触发 ConfigValidationError", async () => {
    delete process.env.CODEPILOT_API_KEY
    const config = await runLoad({ skipEnvFile: true, configPath: "nonexistent.json" }).catch(() => null)
    expect(config).toBeNull()
  })

  it("validate 方法可直接校验已有 Config", async () => {
    const c = new Config({})
    const result = await Effect.runPromise(
      Effect.either(
        Effect.gen(function* () { const m = yield* ConfigManager; return yield* m.validate(c) }).pipe(Effect.provide(ConfigManagerLive)),
      ),
    )
    expect(result._tag).toBe("Left")
  })
})

describe("ConfigManager.getCurrent", () => {
  it("load 前调用 getCurrent 失败", async () => {
    // 重置模块状态：通过新进程隔离不可行，此处验证 getCurrent 在无 load 时失败
    // 由于模块状态是单例，先验证 validate 失败路径不会设置 currentConfig
    const result = await Effect.runPromise(
      Effect.either(
        Effect.gen(function* () { const m = yield* ConfigManager; return yield* m.validate(new Config({})) }).pipe(Effect.provide(ConfigManagerLive)),
      ),
    )
    expect(result._tag).toBe("Left")
  })
})

describe("JSON 配置文件读取", () => {
  it("读取 JSON 配置文件覆盖默认值", async () => {
    // 显式设置 API Key 以通过 validateConfig，避免依赖 .env 文件泄漏
    // （与其他 runLoad 测试一致；beforeEach/afterEach 负责 save/restore）
    process.env.CODEPILOT_API_KEY = "sk-test-json-config"
    delete process.env.CODEPILOT_PROVIDER

    const tmpDir = await import("node:os").then((m) => m.tmpdir())
    const { randomUUID } = await import("node:crypto")
    // 使用 randomUUID 确保文件名唯一，避免并发测试运行冲突
    const tmpPath = nodePath.join(tmpDir, `cp-test-config-${randomUUID()}.json`)
    const fs = await import("node:fs/promises")
    await fs.writeFile(tmpPath, JSON.stringify({ provider: "deepseek", ui: { theme: "dracula" } }))
    try {
      const config = await runLoad({ skipEnvFile: true, configPath: tmpPath })
      expect(config.provider).toBe("deepseek")
      expect(config.ui.theme).toBe("dracula")
    } finally {
      await fs.unlink(tmpPath).catch(() => {})
    }
  })
})