// packages/cli/src/app.ts
// 应用组装根 — 对应 Python app.py + app_factory.py
// 用 Effect Layer 组装所有组件

import { Effect, Layer } from "effect"
import {
  AgentLoopService,
  makeAgentLoopLive,
  SessionStoreLive,
  type ToolRegistry,
  type ToolDefinition,
  type UICallback,
  allBuiltins,
} from "@codepilot/core"
import { LLMProvider, createProviderFromConfig, type ProviderConfig } from "@codepilot/llm"
import { adaptLLMProvider } from "./llm-adapter"
import { createConsoleDisplay } from "./console-display"

// ============================================================================
// AppConfig — 应用配置
// ============================================================================

export interface AppConfig {
  readonly providerType: "anthropic" | "openai-compat"
  readonly apiKey: string
  readonly model: string
  readonly providerName: string
  readonly baseUrl?: string
  readonly workspace?: string
  readonly verbose?: boolean
  readonly maxToolCallsPerTurn?: number
  readonly maxIterations?: number
}

// ============================================================================
// AppRuntime — 运行时容器
// ============================================================================

export interface AppRuntime {
  readonly config: AppConfig
  readonly layer: Layer.Layer<AgentLoopService>
  readonly display: UICallback
  readonly toolRegistry: ToolRegistry
}

// ============================================================================
// ToolRegistryAdapter — 将工具数组适配为 ToolRegistry 接口
// ============================================================================

function makeToolRegistryAdapter(
  tools: ReadonlyArray<ToolDefinition>,
): ToolRegistry {
  return {
    get: (name: string) => tools.find((t) => t.name === name),
    list: () => tools as ToolDefinition[],
    filterByPolicy: (opts: { readonly readonly: boolean }) =>
      opts.readonly
        ? (tools.filter((t) => t.idempotent !== false) as ToolDefinition[])
        : (tools as ToolDefinition[]),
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

export async function createApp(config: AppConfig): Promise<AppRuntime> {
  // 1. 构造 LLM Provider Layer
  const providerConfig: ProviderConfig = {
    type: config.providerType,
    apiKey: config.apiKey,
    baseUrl: config.baseUrl,
  }
  const llmLayer = createProviderFromConfig(providerConfig)

  // 2. 从 LLM Layer 中提取 LLMProviderService 实例
  const llmService = await Effect.runPromise(
    Effect.gen(function* () {
      const svc = yield* LLMProvider
      return svc
    }).pipe(Effect.provide(llmLayer)),
  )

  // 3. 构造 AgentLoop Provider 适配器
  const provider = adaptLLMProvider(llmService, {
    model: config.model,
    provider: config.providerName,
  })

  // 4. 构造工具注册表（直接使用 allBuiltins 数组）
  const toolRegistry = makeToolRegistryAdapter(allBuiltins as unknown as ToolDefinition[])

  // 5. 构造显示管理器
  const display = createConsoleDisplay({
    verbose: config.verbose,
    noColor: !process.stdout.isTTY,
  })

  // 6. 组装 AgentLoopService Layer
  const agentLayer = makeAgentLoopLive({
    provider,
    toolRegistry,
    uiCallback: display,
    maxToolCallsPerTurn: config.maxToolCallsPerTurn,
    maxIterations: config.maxIterations,
  })

  // 7. 合并 Layer 构建运行时
  const fullLayer = Layer.merge(agentLayer, SessionStoreLive)

  return {
    config,
    layer: fullLayer,
    display,
    toolRegistry,
  }
}

// ============================================================================
// 辅助：从 CliArgs 构造 AppConfig
// ============================================================================

import type { CliArgs } from "./args"

export function configFromArgs(args: CliArgs): AppConfig {
  const providerName = args.provider ??
    process.env.CODEPILOT_PROVIDER ??
    "anthropic"
  const providerType = providerName === "anthropic" ? "anthropic" : "openai-compat"
  const apiKey =
    args.apiKey ??
    process.env.CODEPILOT_API_KEY ??
    process.env.ANTHROPIC_API_KEY ??
    process.env.OPENAI_API_KEY ??
    ""

  // 根据 provider 设置默认 baseUrl 和 model
  const defaults = PROVIDER_DEFAULTS[providerName] ?? PROVIDER_DEFAULTS["openai-compat"]!
  const baseUrl =
    process.env.CODEPILOT_BASE_URL ??
    process.env[`${providerName.toUpperCase()}_BASE_URL`] ??
    defaults.baseUrl
  const model =
    args.model ??
    process.env.CODEPILOT_MODEL ??
    defaults.model

  return {
    providerType,
    apiKey,
    model,
    providerName,
    baseUrl,
    workspace: args.workspace ?? process.cwd(),
    verbose: args.verbose,
  }
}

// ============================================================================
// Provider 默认配置
// ============================================================================

const PROVIDER_DEFAULTS: Record<string, { readonly baseUrl: string; readonly model: string }> = {
  anthropic: {
    baseUrl: "https://api.anthropic.com",
    model: "claude-3-5-sonnet-20241022",
  },
  "openai-compat": {
    baseUrl: process.env.OPENAI_BASE_URL ?? "https://api.openai.com",
    model: "gpt-4o",
  },
  sensenova: {
    baseUrl: "https://token.sensenova.cn",
    model: "sensenova-6.7-flash-lite",
  },
  openai: {
    baseUrl: "https://api.openai.com",
    model: "gpt-4o",
  },
}
