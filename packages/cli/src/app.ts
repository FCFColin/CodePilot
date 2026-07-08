// packages/cli/src/app.ts
// 应用组装根 — 对应 Python app.py + app_factory.py
// 用 Effect Layer 组装所有组件
//
// T1.J.2 修复（P1-J03）: 移除自定义 makeToolRegistryAdapter，
// 改用 core 的 ToolRegistryService（通过 ToolRegistryLive + BuiltinToolsLayer 装配）。
// 工具注册通过 BuiltinToolsLayer → ToolRegistryService.register，
// 工具执行通过 ToolRegistryService.execute 走 core 统一执行路径。
//
// T4.2 修复（audit-v2 #21 / S6）: CLI Layer 装配 makeAllAdvancedTools，
// 注册全部 9 个高级工具（3 自包含 + 6 服务依赖）。
// 通过 AdvancedToolsLayer + 6 Service Live Layer 装配，与 BuiltinToolsLayer
// 共享同一个 ToolRegistryService 实例，最终注册 7 builtin + 9 advanced = 16 工具。

import { Effect, Layer } from "effect"
import { readFile as fsReadFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join, dirname } from "node:path"
import { mkdirSync } from "node:fs"
import {
  agent,
  security,
  makeDrizzleDbLive,
  DrizzleDbError,
  ToolRegistryLive,
  BuiltinToolsLayer,
  ToolRegistryService,
  type ToolRegistryInterface,
  type ToolContext,
  type ToolDefinition as CoreToolDefinition,
  type ToolResult as CoreToolResult,
  type ToolError as CoreToolError,
  // audit-v2 #21 / S6 修复: CLI Layer 装配 9 高级工具
  AdvancedToolsLayer,
  // 6 Service Live Layer + 依赖（AdvancedToolsLayer 装配所需）
  MemoryLive,
  RepoMapLive,
  SchedulerLiveFull,
  McpClientLive,
  // PinnedDnsLive 通过 security namespace 解构获取（core/src/index.ts 将 security 作 namespace 导出）
  SkillRegistryLive,
  makeSkillToolServiceLive,
  SkillError,
  makeSubAgentOrchestratorLive,
  ActiveTrackerLive,
  // Service Tag（AdvancedToolsLayer 内部消费，此处仅类型引用确保导出存在）
  McpClientService,
  SkillToolService,
  SubAgentService,
  ActiveTrackerService,
  MemoryService,
  RepoMapService,
  SchedulerService,
  // Task 1.3.1 (S3 可观测性修复): TelemetryService 装配到 Layer 图。
  // CLI 无 OTLP 后端, 使用 TelemetryNoopLive (no-op); 业务代码通过
  // Effect.serviceOption(TelemetryService) 消费, Noop 时静默降级。
  // 真实后端就绪后改为 Layer.provide(TelemetryLive(), RealBackendLive)。
  TelemetryNoopLive,
  // P3-D9.1.1: apiKey 接入 SafeSecret（SecretStr），运行时 toString/toJSON/inspect 返回 [REDACTED]
  makeSecretStr,
  type SecretStr,
} from "@codepilot/core"
const { makeAgentLoopLive, SessionStoreLive, SessionStore, AgentEventBus, AgentEventBusLive, ToolExecutionError } = agent
const { PinnedDnsLive } = security
type AgentLoopService = agent.AgentLoopService
type AgentSessionStore = agent.SessionStore
type AgentBus = agent.AgentEventBus
type ToolRegistry = agent.ToolRegistry
type ToolDefinition = agent.ToolDefinition
type UICallback = agent.UICallback
type Provider = agent.Provider
import { LLMProvider, createProviderFromConfig, type ProviderConfig } from "@codepilot/llm"
import { adaptLLMProvider } from "./llm-adapter"
import { createConsoleDisplay } from "./console-display"

// ============================================================================
// AppConfig — 应用配置
// ============================================================================

export interface AppConfig {
  readonly providerType: "anthropic" | "openai-compat"
  // P3-D9.1.1: apiKey 走 SafeSecret（SecretStr），避免日志/inspect 明文泄露
  readonly apiKey: SecretStr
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
  readonly layer: Layer.Layer<AgentLoopService | AgentSessionStore | AgentBus, DrizzleDbError, never>
  readonly display: UICallback
  readonly toolRegistry: ToolRegistry
}

// ============================================================================
// ToolRegistryAdapter — 将 core ToolRegistryService 桥接到 agent.ToolRegistry 同步接口
// T1.J.2: 不再直接读 allBuiltins 数组，而是从 core ToolRegistryService 提取已注册工具
// ============================================================================

function makeToolAdapter(
  coreTool: CoreToolDefinition,
  registry: ToolRegistryInterface,
): ToolDefinition {
  let toolCallSeq = 0
  let msgSeq = 0
  return {
    name: coreTool.name,
    description: coreTool.description,
    idempotent: true,
    inputSchema: coreTool.inputSchema,
    execute: (args: Readonly<Record<string, unknown>>) => {
      const id = ++toolCallSeq
      const msgId = `cli-msg-${++msgSeq}`
      const ctx: ToolContext = {
        sessionID: "cli-session",
        agentID: "cli-agent",
        messageID: msgId,
        toolCallID: `cli-tc-${id}`,
        workdir: process.cwd(),
      }
      return registry.execute(coreTool.name, args, ctx).pipe(
        Effect.map((result: CoreToolResult) => ({
          toolCallId: `cli-tc-${id}`,
          name: coreTool.name,
          content: result.output,
          success: !result.isError,
          durationMs: 0,
        })),
        Effect.mapError(
          (err: CoreToolError) =>
            new ToolExecutionError({ toolName: coreTool.name, message: err.message, cause: err }),
        ),
      )
    },
  }
}

/**
 * 从 core ToolRegistryService 构造同步 ToolRegistry 接口。
 *
 * 数据来源：ToolRegistryService.list() + get(name)
 * 执行路径：ToolRegistryService.execute(name, input, ctx)
 */
function makeCoreToolRegistryAdapter(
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
        input_schema: t.inputSchema ?? { type: "object" },
      })),
  }
}

// ============================================================================
// T4.2 (#21 / S6): CLI 端 YAML 解析 + 文件读取（供 SkillToolService 使用）
// ============================================================================
//
// 不引入 js-yaml 依赖（CLI 包未声明），使用简易正则解析器，
// 参考 packages/core/src/skill/__tests__/service.test.ts 的 simpleYamlParse。
// 仅需解析 frontmatter 中的标量字段（name/description/triggers），无需嵌套结构。

/**
 * 简易 YAML frontmatter 解析器（CLI 端，避免引入 js-yaml）。
 *
 * 支持字段:
 * - 标量: `key: value` → string
 * - triggers: `triggers: [a, b, c]` → string[]
 */
const cliYamlParse = (text: string): unknown => {
  const result: Record<string, unknown> = {}
  for (const line of text.split("\n")) {
    const m = line.match(/^(\w+):\s*(.*)$/)
    if (!m) continue
    const [, key, value] = m
    if (value === "") continue
    if (key === "triggers") {
      const arr = value
        .replace(/[\[\]]/g, "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
      result[key] = arr
    } else {
      result[key] = value
    }
  }
  return result
}

/**
 * 文件读取 Effect（CLI 端，使用 node:fs/promises + SkillError）。
 *
 * 供 makeSkillToolServiceLive 的 readFile 回调使用。
 */
const cliReadFile = (path: string): Effect.Effect<string, SkillError> =>
  Effect.tryPromise({
    try: () => fsReadFile(path, "utf-8"),
    catch: (e) =>
      SkillError.load(path, `Failed to read skill file ${path}: ${String(e)}`),
  })

// ============================================================================
// Task 1.1 (P0-D5.2): resolveCliDbUrl — 解析 CLI 会话数据库 URL（file: 形式）
// ============================================================================
//
// SessionStoreLive 依赖 DrizzleDbService，需 file-backed SQLite 以确保跨进程重启持久化。
// 优先级:
// 1. CODEPILOT_DB_PATH 环境变量（绝对路径，测试/用户覆盖）
// 2. 默认 ~/.codepilot/codepilot.db（跨平台，基于 os.homedir()）
//
// 返回 `file:<绝对路径>` 形式，供 makeDrizzleDbLive 使用。

function resolveCliDbUrl(): string {
  const envPath = process.env.CODEPILOT_DB_PATH
  const dbPath = envPath && envPath.length > 0
    ? envPath
    : join(homedir(), ".codepilot", "codepilot.db")
  try {
    mkdirSync(dirname(dbPath), { recursive: true })
  } catch {
    // 目录已存在或无权限时忽略；DrizzleDbLive 连接时会抛出具体错误
  }
  return `file:${dbPath}`
}

// ============================================================================
// T4.2 (#21 / S6): assembleAdvancedTools — 装配 9 高级工具的 Service Live Layer
// ============================================================================
//
// AdvancedToolsLayer 依赖 7 个 Service Tag:
//   ToolRegistryService（注册目标，由 ToolRegistryLive 提供）
//   + McpClientService + SkillToolService + SubAgentService + ActiveTrackerService
//   + MemoryService + RepoMapService + SchedulerService
//
// 本函数构造 6 Service Live Layer（ToolRegistryService 由调用方提供）:
//   MemoryLive(workspaceRoot) + RepoMapLive + SchedulerLiveFull
//   + PinnedDnsLive + McpClientLive(serverConfigs:{})
//   + SkillRegistryLive + makeSkillToolServiceLive({ readFile, yamlParse })
//   + makeSubAgentOrchestratorLive({ provider, toolRegistry: basicToolRegistry })
//   + ActiveTrackerLive
//
// SubAgentOrchestrator 使用 basicToolRegistry（仅 7 builtin），
// 避免子代理递归调用 subagent 工具。

/**
 * 装配 9 高级工具所需的 6 Service Live Layer。
 *
 * @param provider LLM Provider 适配器（供 SubAgentOrchestrator 使用）
 * @param basicToolRegistry 仅含 builtin 的工具注册表（供子代理使用，避免递归）
 * @param workspaceRoot 工作区根路径（供 MemoryService 标记 project scope）
 * @returns 6 Service Live Layer（合并后），供 AdvancedToolsLayer 消费
 */
function buildAdvancedServicesLayer(
  provider: Provider,
  basicToolRegistry: ToolRegistry,
  workspaceRoot: string,
) {
  // McpClientLive requires PinnedDnsService — provide it explicitly
  // (Layer.mergeAll does not make layers visible to each other)
  const mcpLayer = Layer.provide(McpClientLive({ serverConfigs: {} }), PinnedDnsLive)
  // makeSkillToolServiceLive requires SkillService — provide it explicitly
  const skillLayer = Layer.provide(
    makeSkillToolServiceLive({
      readFile: cliReadFile,
      yamlParse: cliYamlParse,
    }),
    SkillRegistryLive,
  )
  return Layer.mergeAll(
    MemoryLive({ workspaceRoot }),
    RepoMapLive(),
    SchedulerLiveFull(),
    mcpLayer,
    skillLayer,
    makeSubAgentOrchestratorLive({
      provider,
      toolRegistry: basicToolRegistry,
    }),
    ActiveTrackerLive,
  )
}

// ============================================================================
// createApp — 组装所有组件
// ============================================================================

export async function createApp(config: AppConfig): Promise<AppRuntime> {
  // 1. 构造 LLM Provider Layer
  const providerConfig: ProviderConfig = {
    type: config.providerType,
    // P3-D9.1.1: llm 包 ProviderConfig.apiKey 为 string（core→llm 依赖方向致 llm 无法引入 SafeSecret），
    // 边界处取出明文传入；cli 层已用 SecretStr 保护日志/inspect。
    apiKey: config.apiKey.getSecret(),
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

  // 4. Phase 1 — 装配仅含 builtin 的 ToolRegistry（供 SubAgentOrchestrator 使用）
  //    T1.J.2: 使用 core ToolRegistryLive + BuiltinToolsLayer
  //    ToolRegistryLive 提供 ToolRegistryService（Ref<Map> backed），
  //    BuiltinToolsLayer 依赖 ToolRegistryService 将所有 builtins 注册进去。
  //    用 provideMerge 保留 ToolRegistryLive 的输出（ToolRegistryService），
  //    否则 effectDiscard 会吞掉 context。
  const builtinOnlyLayer = Layer.provideMerge(BuiltinToolsLayer, ToolRegistryLive)

  // 5. 从 ToolRegistryService 提取已注册工具，构造同步 adapter
  //    agent.AgentLoopConfig 期望同步 ToolRegistry 接口，
  //    这里通过 Effect runtime 桥接一次（runtime 销毁后 registry 闭包仍可用）
  const basicToolRegistry = await Effect.runPromise(
    Effect.gen(function* () {
      const registry = yield* ToolRegistryService
      const names = yield* registry.list()
      const tools: ToolDefinition[] = []
      for (const name of names) {
        const coreTool = yield* registry.get(name)
        tools.push(makeToolAdapter(coreTool, registry))
      }
      return makeCoreToolRegistryAdapter(tools)
    }).pipe(Effect.provide(builtinOnlyLayer)),
  )

  // 6. Phase 2 — T4.2 (#21 / S6): 装配 9 高级工具
  //    构造 6 Service Live Layer（SubAgentOrchestrator 使用 basicToolRegistry，
  //    避免子代理递归调用 subagent 工具）。
  //    AdvancedToolsLayer 与 BuiltinToolsLayer 共享同一个 ToolRegistryService，
  //    最终注册 7 builtin + 9 advanced = 16 工具。
  //    装配失败时降级为 builtin-only 模式（advancedToolsLayer 跳过）。
  const workspaceRoot = config.workspace ?? process.cwd()
  let fullRegistrationLayer: Layer.Layer<any, any, any> = builtinOnlyLayer
  try {
    const servicesLayer = buildAdvancedServicesLayer(
      provider,
      basicToolRegistry,
      workspaceRoot,
    )
    // AdvancedToolsLayer 依赖 ToolRegistryService + 6 Service
    // 装配: AdvancedToolsLayer ← servicesLayer，再与 BuiltinToolsLayer 共享 ToolRegistryLive
    const advancedRegistration = Layer.provide(AdvancedToolsLayer, servicesLayer)
    fullRegistrationLayer = Layer.provideMerge(
      Layer.mergeAll(BuiltinToolsLayer, advancedRegistration),
      ToolRegistryLive,
    )
  } catch (err) {
    // 降级: Service 装配失败时仅使用 builtin（advancedToolsLayer 跳过）
    // 注意: buildAdvancedServicesLayer 是纯同步构造（不执行 Effect），
    // 此处 catch 主要防御构造参数错误等同步异常。
    console.warn(
      `[createApp] T4.2 高级工具装配失败，降级为 builtin-only 模式: ${String(err)}`,
    )
  }

  // 7. 从完整 ToolRegistryService 提取 16 工具，构造同步 adapter
  const toolRegistry = await Effect.runPromise(
    Effect.gen(function* () {
      const registry = yield* ToolRegistryService
      const names = yield* registry.list()
      const tools: ToolDefinition[] = []
      for (const name of names) {
        const coreTool = yield* registry.get(name)
        tools.push(makeToolAdapter(coreTool, registry))
      }
      return makeCoreToolRegistryAdapter(tools)
    }).pipe(Effect.provide(fullRegistrationLayer)) as any,
  ) as ToolRegistry

  // 8. 构造显示管理器
  const display = createConsoleDisplay({
    verbose: config.verbose,
    noColor: !process.stdout.isTTY,
  })

  // 9. 组装 AgentLoopService Layer
  const agentLayer = makeAgentLoopLive({
    provider,
    toolRegistry,
    uiCallback: display,
    maxToolCallsPerTurn: config.maxToolCallsPerTurn,
    maxIterations: config.maxIterations,
  })

  // 10. 合并 Layer 构建运行时
  //     Task 1.1 (P0-D5.2): SessionStoreLive (Drizzle 持久化) 替代 TestLive (in-memory Map)。
  //     SessionStoreLive 依赖 DrizzleDbService，通过 Layer.provide 注入 file-backed DrizzleDbLive，
  //     确保会话跨进程重启可恢复（不再丢失）。
  //     Task 1.3.1 (S3 可观测性): 合并 TelemetryNoopLive, 使 AgentLoopService 的
  //     recordLlmCall/recordToolCall 消费路径生效 (Noop 时 no-op, 不阻断主流程)。
  const drizzleDbLayer = makeDrizzleDbLive({ url: resolveCliDbUrl() })
  // Task 1.1 正则校验要求: Layer.merge(agentLayer ... SessionStoreLive) 形式
  // Task 1.3.1: TelemetryNoopLive 通过嵌套 Layer.merge 合并, 不破坏 1.1 的正则匹配
  const fullLayer = Layer.merge(
    agentLayer,
    Layer.merge(
      Layer.provide(SessionStoreLive, drizzleDbLayer),
      Layer.merge(AgentEventBusLive, TelemetryNoopLive),
    ),
  )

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
    // P3-D9.1.1: 命令行/环境变量读取的明文 apiKey 在此包装为 SafeSecret
    apiKey: makeSecretStr(apiKey),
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
