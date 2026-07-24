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
// runGoal 端到端 — makeMockApp 辅助函数
// ============================================================================

/**
 * 直接构造 AppRuntime（绕过 createApp 真实 LLM 装配），
 * 用 mock provider + mock toolRegistry 走完 runGoal 完整流程。
 */
function makeMockApp(
  provider: Provider,
  toolRegistry: ToolRegistry,
  display: UICallback,
): AppRuntime {
  const agentLayer = makeAgentLoopLive({
    provider,
    toolRegistry,
    uiCallback: display,
    modelId: "deepseek-chat",
  })
  const baseDepsLayer = Layer.mergeAll(
    SessionStoreTestLive,
    AgentEventBusTestLive,
    makeDrizzleDbLive({ url: "file::memory:" }),
  )
  const agentLoopLayer = Layer.provide(agentLayer, baseDepsLayer)
  const fullLayer = Layer.mergeAll(baseDepsLayer, agentLoopLayer)
  return {
    config: {
      providerType: "anthropic",
      apiKey: makeSecretStr("mock-key"),
      model: "mock-model",
      providerName: "mock",
      baseUrl: "https://api.anthropic.com",
    },
    layer: fullLayer,
    display,
    toolRegistry,
  }
}

describe("CLI e2e — runGoal 端到端", () => {
  it("goal 模式：prompt 前缀 '目标: ' + 正常响应", async () => {
    const stdout = makeCaptureStream()
    const stderr = makeCaptureStream()
    const display = createConsoleDisplay({ stdout, stderr, noColor: true })

    const provider = makeMockProvider({ responses: [resp(`Goal accomplished ${GOAL_ACHIEVED_MARKER}`)] })
    const registry = makeMockToolRegistry([])
    const app = makeMockApp(provider, registry, display)

    await runGoal(app, "build feature X")

    expect(stdout.text()).toContain("Goal accomplished")
  })

  it("goal 模式支持工具调用", async () => {
    const stdout = makeCaptureStream()
    const stderr = makeCaptureStream()
    const display = createConsoleDisplay({ stdout, stderr, noColor: true })

    const provider = makeMockProvider({
      responses: [
        resp("planning", [tc("read_file", { path: "plan.md" })]),
        resp(`executed ${GOAL_ACHIEVED_MARKER}`),
      ],
    })
    const registry = makeMockToolRegistry([
      { name: "read_file", resultContent: "plan content" },
    ])
    const app = makeMockApp(provider, registry, display)

    await runGoal(app, "implement plan")

    const stderrText = stderr.text()
    expect(stderrText).toContain("read_file")
    expect(stderrText).toContain("plan content")
    expect(stdout.text()).toContain("executed")
  })
})

