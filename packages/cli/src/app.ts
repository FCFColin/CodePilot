// packages/cli/src/app.ts
// 应用组装根 — 对应 Python app.py + app_factory.py
// 用 Effect Layer 组装所有组件

import { Effect, Layer, Runtime } from "effect"
import {
  AgentLoopService,
  makeAgentLoopLive,
  SessionStoreLive,
  type ToolRegistry,
  type ToolDefinition,
  type UICallback,
  ToolRegistryLive,
  BuiltinToolsLayer,
  ToolRegistryService,
} from "@codepilot/core"
import { LLMProvider, createProviderFromConfig, type ProviderConfig } from "@codepilot/llm"
import { adaptLLMProvider } from "./llm-adapter"
import { createConsoleDisplay } from "./console-display"

// ============================================================================
// AppConfig — 应用配置
// ============================================================================

export interface AppConfig {
  /** LLM provider 类型 */
  readonly providerType: "anthropic" | "openai-compat"
  /** API Key */
  readonly apiKey: string
  /** 模型名 */
  readonly model: string
  /** provider 名称（如 anthropic / openai-compat） */
  readonly providerName: string
  /** baseUrl（可选，用于 OpenAI 兼容） */
  readonly baseUrl?: string
  /** 工作目录 */
  readonly workspace?: string
  /** verbose 模式 */
  readonly verbose?: boolean
  /** 最大工具调用次数/轮 */
  readonly maxToolCallsPerTurn?: number
  /** 最大迭代次数 */
  readonly maxIterations?: number
}

// ============================================================================
// AppRuntime — 运行时容器
// ============================================================================

export interface AppRuntime {
  readonly config: AppConfig
  readonly runtime: Runtime.Runtime<AgentLoopService | typeof SessionStoreLive.Target>
  /** 显示管理器 */
  readonly display: UICallback
  /** 工具注册表（直接接口，供 AgentLoop 使用） */
  readonly toolRegistry: ToolRegistry
}

// ============================================================================
// ToolRegistryAdapter — 将 ToolRegistryService 适配为 ToolRegistry 接口
// ============================================================================

/**
 * 从 Effect Runtime 中提取已注册的工具，构造一个满足
 * AgentLoop.ToolRegistry 接口的对象。
 */
function makeToolRegistryAdapter(
  tools: ReadonlyArray<ToolDefinition>,
): ToolRegistry {
  return {
    get: (name: string) => tools.find((t) => t.name === name),
    list: () => tools,
    filterByPolicy: (opts: { readonly readonly: boolean }) =>
      opts.readonly
        ? tools.filter((t) => t.idempotent !== false)
        : tools,
    formatToolsForLLM: () =>
      tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: { type: "object", properties: {} },
      })),
  }
}

// ============================================================================
// createApp — 组装所有组件
// ============================================================================

/**
 * 创建应用运行时。
 *
 * 组装流程:
 * 1. createProviderFromConfig → LLMProvider Layer
 * 2. 从 LLMProvider 构造 AgentLoop.Provider（adaptLLMProvider）
 * 3. ToolRegistryLive + BuiltinToolsLayer → 工具注册表
 * 4. SessionStoreLive → 会话存储
 * 5. makeAgentLoopLive → AgentLoopService
 * 6. createConsoleDisplay → UICallback
 */
export async function createApp(config: AppConfig): Promise<AppRuntime> {
  // 1. 构造 LLM Provider Layer
  const providerConfig: ProviderConfig = {
    type: config.providerType,
    apiKey: config.apiKey,
    baseUrl: config.baseUrl,
  }
  const llmLayer = createProviderFromConfig(providerConfig)

  // 2. 从 LLM Layer 中提取 LLMProviderService 实例
  const llmRuntime = await Effect.runPromise(
    Effect.gen(function* () {
      const svc = yield* LLMProvider
      return svc
    }).pipe(Effect.provide(llmLayer)),
  )

  // 3. 构造 AgentLoop Provider 适配器
  const provider = adaptLLMProvider(llmRuntime, {
    model: config.model,
    provider: config.providerName,
  })

  // 4. 构造工具注册表（从 BuiltinToolsLayer 提取已注册工具）
  const toolsLayer = Layer.provide(BuiltinToolsLayer, ToolRegistryLive)
  const tools = await Effect.runPromise(
    Effect.gen(function* () {
      const registry = yield* ToolRegistryService
      return yield* registry.list()
    }).pipe(Effect.provide(toolsLayer)),
  )
  // list() 返回的是名字数组，需要获取完整定义
  const toolDefs = await Effect.runPromise(
    Effect.gen(function* () {
      const registry = yield* ToolRegistryService
      const names = yield* registry.list()
      const defs: ToolDefinition[] = []
      for (const name of names) {
        const def = yield* registry.get(name)
        defs.push(def)
      }
      return defs
    }).pipe(Effect.provide(toolsLayer)),
  )
  const toolRegistry = makeToolRegistryAdapter(toolDefs)

  // 5. 构造显示管理器
  const display = createConsoleDisplay({
    verbose: config.verbose,
    noColor: !process.stdout.isTTY,
  })

  // 6. 组装 AgentLoopService Layer
  const agentLoopConfig = {
    provider,
    toolRegistry,
    uiCallback: display,
    maxToolCallsPerTurn: config.maxToolCallsPerTurn,
    maxIterations: config.maxIterations,
  }
  const agentLayer = makeAgentLoopLive(agentLoopConfig)

  // 7. 合并所有 Layer 构建运行时
  const fullLayer = Layer.merge(agentLayer, SessionStoreLive)
  const runtime = Runtime.make(await Effect.runtime.pipe(Effect.provide(fullLayer)))

  return {
    config,
    runtime,
    display,
    toolRegistry,
  }
}

// ============================================================================
// 辅助：从 CliArgs 构造 AppConfig
// ============================================================================

import type { CliArgs } from "./args"

/**
 * 从 CliArgs 构造 AppConfig。
 *
 * 环境变量优先级: CLI 参数 > 环境变量 > 默认值
 */
export function configFromArgs(args: CliArgs): AppConfig {
  const providerName = args.provider ?? process.env.CODEPILOT_PROVIDER ?? "anthropic"
  const providerType = providerName === "anthropic" ? "anthropic" : "openai-compat"
  const apiKey =
    args.apiKey ??
    process.env.ANTHROPIC_API_KEY ??
    process.env.OPENAI_API_KEY ??
    ""
  const model =
    args.model ??
    process.env.CODEPILOT_MODEL ??
    (providerType === "anthropic" ? "claude-3-5-sonnet-20241022" : "gpt-4o")

  return {
    providerType,
    apiKey,
    model,
    providerName,
    workspace: args.workspace ?? process.cwd(),
    verbose: args.verbose,
  }
}
