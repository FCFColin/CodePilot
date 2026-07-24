/**
 * CLI 完整流程 e2e 测试 — T1.H.2
 *
 * 验证 CLI 包端到端流程：
 * - 参数解析（parseArgs）所有分支：位置参数 / --flag / --value / 短选项 / 错误路径
 * - 配置构造（configFromArgs）：env / args / 默认值 / provider 切换
 * - 控制台显示（createConsoleDisplay）：UICallback 完整事件流转
 * - LLM 适配器（adaptLLMProviderToRunner）：LLMEvent[] → ProviderResponse 收集
 * - AppRuntime 组装（createApp）：mock LLM provider，验证 layer 装配与 runSingle 端到端
 * - runSingle / runGoal：mock provider + mock toolRegistry，验证 stream 完整执行
 *
 * 使用 mock provider，不调用真实 LLM API；不依赖真实文件系统。
 */
import { describe, it, expect, beforeEach, afterEach, mock } from "bun:test"
import { Effect, Layer, Stream } from "effect"
import { makeDrizzleDbLive } from '../src/database'
import { parseArgs, showHelp, showVersion } from "../../cli/src/args"
import {
  configFromArgs,
  createApp,
  type AppConfig,
  type AppRuntime,
} from "../../cli/src/app"
import { runSingle, runGoal } from "../../cli/src/repl"
import { createConsoleDisplay } from "../../cli/src/console-display"
import { adaptLLMProviderToRunner, agent, makeSecretStr } from "../src"
import { GOAL_ACHIEVED_MARKER } from "../src/agent/pipeline"
const {
  AgentLoopService,
  makeAgentLoopLive,
  SessionStore,
  SessionStoreTestLive,
  AgentEventBusTestLive,
  ToolRegistry,
  ToolDefinition,
  UICallback,
  ToolExecutionError,
} = agent
import type { Provider, ProviderResponse, ToolCall, ToolResult, AgentEvent } from "../src/agent/types"
import { AgentEvent as Ev } from "../src/agent/types"
import type {
  LLMProviderService,
  LLMRequest,
  LLMEvent,
} from "../../llm/src"

// ============================================================================
// 工具：捕获 stdout/stderr 写入
// ============================================================================

interface CapturedStream {
  readonly write: (s: string) => void
  readonly chunks: () => string[]
  readonly text: () => string
}

function makeCaptureStream(): CapturedStream {
  const chunks: string[] = []
  return {
    write: (s: string) => void chunks.push(s),
    chunks: () => [...chunks],
    text: () => chunks.join(""),
  }
}

// ============================================================================
// Mock Provider（与 agent-loop.test.ts 一致）
// ============================================================================

interface MockProviderOpts {
  readonly responses: ProviderResponse[]
  readonly raiseOnCall?: number
}

function makeMockProvider(opts: MockProviderOpts): Provider {
  let idx = 0
  let callCount = 0
  return {
    stream: () =>
      Effect.gen(function* () {
        if (opts.raiseOnCall !== undefined && callCount === opts.raiseOnCall) {
          callCount++
          return Stream.fromIterable([Ev.error("mock error")])
        }
        callCount++
        if (idx >= opts.responses.length) {
          idx = opts.responses.length - 1
        }
        const response = opts.responses[idx++] ?? opts.responses[opts.responses.length - 1]
        const events: AgentEvent[] = []
        if (response.text) events.push(Ev.textDelta(response.text))
        if (response.thinking) events.push(Ev.thinkingDelta(response.thinking))
        for (const tc of response.toolCalls) events.push(Ev.toolCall(tc.name, tc.arguments))
        events.push(Ev.usage(response.usage.inputTokens, response.usage.outputTokens))
        return Stream.fromIterable(events)
      }),
    formatAssistantMessage: (text, toolCalls) =>
      JSON.stringify({ role: "assistant", text, toolCalls }),
  } as Provider
}

function resp(text: string, toolCalls: ToolCall[] = [], stopReason = "stop"): ProviderResponse {
  return {
    text,
    thinking: "",
    toolCalls,
    stopReason,
    usage: { inputTokens: 10, outputTokens: 20 },
  }
}

function tc(name: string, args: Record<string, unknown> = {}, id = `call-${name}`): ToolCall {
  return { id, name, arguments: args }
}

// ============================================================================
// Mock ToolRegistry
// ============================================================================

function makeMockToolRegistry(tools: Array<{ name: string; resultContent?: string; success?: boolean }>): ToolRegistry {
  const defs: Record<string, ToolDefinition> = {}
  for (const t of tools) {
    defs[t.name] = {
      name: t.name,
      description: `mock ${t.name}`,
      idempotent: false,
      execute: () =>
        Effect.gen(function* () {
          const result = {
            output: t.resultContent ?? `result of ${t.name}`,
            isError: !(t.success ?? true),
          } as unknown as ToolResult
          return result
        }),
    }
  }
  return {
    get: (name) => defs[name],
    list: () => Object.values(defs),
    filterByPolicy: () => Object.values(defs),
    formatToolsForLLM: () =>
      Object.values(defs).map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: { type: "object", properties: {} },
      })),
  }
}

// ============================================================================
// Mock LLMProviderService（用于 adaptLLMProviderToRunner 测试）
// ============================================================================

function makeMockLLMService(events: LLMEvent[]): LLMProviderService {
  return {
    // LLMProviderService.stream 签名：(request) => Stream<LLMEvent, LLMError>
    // 返回 Stream 直接（非 Effect<Stream>），与 provider.ts:21 / mock.ts:207 一致。
    // P1-23: 修复前缺 stream 方法，触发 `llm.stream is not a function` (llm-adapter.ts:191)。
    stream: () => Stream.fromIterable(events),
    generate: () => Effect.succeed(events),
    formatAssistantMessage: (text, toolCalls) => ({ role: "assistant", content: text, toolCalls }),
  } as LLMProviderService
}

// ============================================================================
// 1. parseArgs 完整分支覆盖
// ============================================================================


describe("CLI e2e — parseArgs 分支覆盖", () => {
  it("空 argv 返回空对象", () => {
    const args = parseArgs([])
    expect(args.help).toBeUndefined()
    expect(args.version).toBeUndefined()
    expect(args.prompt).toBeUndefined()
    expect(args.goal).toBeUndefined()
  })

  it("位置参数被识别为 prompt", () => {
    const args = parseArgs(["hello world task"])
    expect(args.prompt).toBe("hello world task")
  })

  it("多个位置参数仅第一个成为 prompt", () => {
    const args = parseArgs(["first", "second", "third"])
    expect(args.prompt).toBe("first")
  })

  it("--help / -h 设置 help=true", () => {
    expect(parseArgs(["--help"]).help).toBe(true)
    expect(parseArgs(["-h"]).help).toBe(true)
  })

  it("--version 设置 version=true", () => {
    expect(parseArgs(["--version"]).version).toBe(true)
  })

  it("布尔标志：--verbose / --json / --dry-run / --no-approve / --no-auto-commit / -c", () => {
    const args = parseArgs([
      "--verbose",
      "--json",
      "--dry-run",
      "--no-approve",
      "--no-auto-commit",
      "-c",
    ])
    expect(args.verbose).toBe(true)
    expect(args.json).toBe(true)
    expect(args.dryRun).toBe(true)
    expect(args.noApprove).toBe(true)
    expect(args.noAutoCommit).toBe(true)
    expect(args.continueLast).toBe(true)
  })

  it("--value 选项：--provider / --model / --api-key / --workspace / --config", () => {
    const args = parseArgs([
      "--provider",
      "openai-compat",
      "--model",
      "gpt-4o",
      "--api-key",
      "sk-xxx",
      "--workspace",
      "/tmp/work",
      "--config",
      "/etc/cp.json",
    ])
    expect(args.provider).toBe("openai-compat")
    expect(args.model).toBe("gpt-4o")
    expect(args.apiKey).toBe("sk-xxx")
    expect(args.workspace).toBe("/tmp/work")
    expect(args.config).toBe("/etc/cp.json")
  })

  it("短选项 -r / -g 接收值", () => {
    const args = parseArgs(["-r", "sess-123", "-g", "build feature X"])
    expect(args.resumeSession).toBe("sess-123")
    expect(args.goal).toBe("build feature X")
  })

  it("长选项 --resume / --goal 接收值", () => {
    const args = parseArgs(["--resume", "abc", "--goal", "do something"])
    expect(args.resumeSession).toBe("abc")
    expect(args.goal).toBe("do something")
  })

  it("--value 选项缺值抛错", () => {
    expect(() => parseArgs(["--provider"])).toThrow(/需要一个值/)
    expect(() => parseArgs(["--model"])).toThrow(/需要一个值/)
    expect(() => parseArgs(["-g"])).toThrow(/需要一个值/)
  })

  it("--value 选项以 - 开头抛错", () => {
    expect(() => parseArgs(["--provider", "-h"])).toThrow(/需要一个值/)
    expect(() => parseArgs(["-g", "--verbose"])).toThrow(/需要一个值/)
  })

  it("未知 -- 选项抛错", () => {
    expect(() => parseArgs(["--unknown-flag"])).toThrow(/未知选项/)
  })

  it("组合：位置参数 + 多个标志 + value 选项", () => {
    const args = parseArgs([
      "do the thing",
      "--verbose",
      "--provider",
      "anthropic",
      "--model",
      "claude-3",
      "--json",
    ])
    expect(args.prompt).toBe("do the thing")
    expect(args.verbose).toBe(true)
    expect(args.provider).toBe("anthropic")
    expect(args.model).toBe("claude-3")
    expect(args.json).toBe(true)
  })
})

// ============================================================================
// 2. showHelp / showVersion
// ============================================================================

describe("CLI e2e — showHelp / showVersion", () => {
  it("showHelp 写入帮助文本到 stdout", () => {
    const stdout = makeCaptureStream()
    const original = process.stdout.write
    process.stdout.write = stdout.write as never
    try {
      showHelp()
    } finally {
      process.stdout.write = original
    }
    const text = stdout.text()
    expect(text).toContain("CodePilot")
    expect(text).toContain("用法")
    expect(text).toContain("--help")
    expect(text).toContain("--version")
  })

  it("showVersion 写入版本到 stdout", () => {
    const stdout = makeCaptureStream()
    const original = process.stdout.write
    process.stdout.write = stdout.write as never
    try {
      showVersion()
    } finally {
      process.stdout.write = original
    }
    const text = stdout.text()
    expect(text).toContain("CodePilot")
    expect(text).toContain("v0.1.0")
  })
})

// ============================================================================
// 3. configFromArgs 完整路径
// ============================================================================

describe("CLI e2e — configFromArgs", () => {
  const envBackup: Record<string, string | undefined> = {}

  beforeEach(() => {
    // 备份并清理环境变量
    for (const k of [
      "CODEPILOT_PROVIDER",
      "CODEPILOT_API_KEY",
      "CODEPILOT_MODEL",
      "CODEPILOT_BASE_URL",
      "ANTHROPIC_API_KEY",
      "OPENAI_API_KEY",
      "OPENAI_BASE_URL",
    ]) {
      envBackup[k] = process.env[k]
      delete process.env[k]
    }
  })

  afterEach(() => {
    // 恢复环境变量
    for (const [k, v] of Object.entries(envBackup)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  })

  it("全部默认：provider=anthropic, model=claude-3-5-sonnet, baseUrl=api.anthropic.com", () => {
    const config = configFromArgs({})
    expect(config.providerName).toBe("anthropic")
    expect(config.providerType).toBe("anthropic")
    expect(config.model).toBe("claude-3-5-sonnet-20241022")
    expect(config.baseUrl).toBe("https://api.anthropic.com")
    expect(config.apiKey).toBe("")
  })

  it("args 优先于 env", () => {
    process.env.CODEPILOT_PROVIDER = "env-provider"
    process.env.CODEPILOT_API_KEY = "env-key"
    const config = configFromArgs({ provider: "args-provider", apiKey: "args-key" })
    expect(config.providerName).toBe("args-provider")
    expect(config.apiKey).toBe("args-key")
  })

  it("ANTHROPIC_API_KEY 作为 fallback", () => {
    process.env.ANTHROPIC_API_KEY = "anthropic-key"
    const config = configFromArgs({})
    expect(config.apiKey).toBe("anthropic-key")
  })

  it("OPENAI_API_KEY 作为更次级 fallback", () => {
    process.env.OPENAI_API_KEY = "openai-key"
    const config = configFromArgs({})
    expect(config.apiKey).toBe("openai-key")
  })

  it("非 anthropic provider 切换为 openai-compat 类型", () => {
    const config = configFromArgs({ provider: "openai" })
    expect(config.providerType).toBe("openai-compat")
    expect(config.providerName).toBe("openai")
  })

  it("sensenova provider 使用专属默认 baseUrl 和 model", () => {
    const config = configFromArgs({ provider: "sensenova" })
    expect(config.providerName).toBe("sensenova")
    expect(config.providerType).toBe("openai-compat")
    expect(config.baseUrl).toBe("https://token.sensenova.cn/v1")
    expect(config.model).toBe("sensenova-6.7-flash-lite")
  })

  it("CODEPILOT_BASE_URL 覆盖默认 baseUrl", () => {
    process.env.CODEPILOT_BASE_URL = "https://custom.example.com"
    const config = configFromArgs({})
    expect(config.baseUrl).toBe("https://custom.example.com")
  })

  it("CODEPILOT_MODEL 覆盖默认 model", () => {
    process.env.CODEPILOT_MODEL = "custom-model"
    const config = configFromArgs({})
    expect(config.model).toBe("custom-model")
  })

  it("workspace 默认为 process.cwd()", () => {
    const config = configFromArgs({})
    expect(config.workspace).toBe(process.cwd())
  })

  it("args.workspace 覆盖默认 workspace", () => {
    const config = configFromArgs({ workspace: "/custom/path" })
    expect(config.workspace).toBe("/custom/path")
  })
})

// ============================================================================
// 4. createConsoleDisplay 完整事件流转
// ============================================================================

