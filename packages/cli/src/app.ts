// packages/cli/src/app.ts
// 应用组装根 — Effect Layer 组装所有组件
//
// unify-entry-layer-v1: CLI 改用 createAppBase 统一装配层，移除 6 个手工 helper。
// createAppBase 装配全部工具+服务（builtin V1+V2 + extended + advanced
// + 7 Service + LocationRegistry + Security + Audit）。
// CLI 仅保留特有装配：LLM Provider + AgentLoop + AgentEventBus + display。

import { Effect, Layer, Logger, LogLevel } from 'effect';
import { readFile as fsReadFile } from 'node:fs/promises';
import {
  createAppBase,
  resolveDbUrl,
  agent,
  makeRunnerProvider,
  LocationRegistry,
  makeToolRegistryFromV2,
  ToolExecutorServiceLive,
  ToolRegistryLive,
  ToolRegistryService,
  SkillError,
} from '@codepilot/core';
// apiKey 统一为 string
const { makeAgentLoopLive, AgentEventBusLive } = agent;
type AgentLoopService = agent.AgentLoopService;
type AgentSessionStore = agent.SessionStore;
type AgentBus = agent.AgentEventBus;
type ToolRegistry = agent.ToolRegistry;
type ToolDefinition = agent.ToolDefinition;
type UICallback = agent.UICallback;
type Provider = agent.Provider;
import { type ProviderConfig, type ProviderType } from '@codepilot/llm';
import { createStreamingDisplay } from './streaming-display';

// ============================================================================
// AppConfig — 应用配置
// ============================================================================

export interface AppConfig {
  readonly providerType: ProviderType;
  // apiKey 明文 (SecretStr 在安全边界处处理)
  readonly apiKey: string;
  readonly model: string;
  readonly providerName: string;
  readonly baseUrl?: string;
  readonly workspace?: string;
  readonly verbose?: boolean;
  readonly maxToolCallsPerTurn?: number;
  readonly maxIterations?: number;
  /** 自动模式：跳过权限检查 */
  readonly autoMode?: boolean;
  /** 是否启用自动压缩 */
  readonly enableCompaction?: boolean;
}

// ============================================================================
// AppRuntime — 运行时容器
// ============================================================================

export interface AppRuntime {
  readonly config: AppConfig;
  readonly layer: Layer.Layer<AgentLoopService | AgentSessionStore | AgentBus, unknown, never>;
  readonly display: UICallback;
  readonly toolRegistry: ToolRegistry;
}

// ============================================================================
// CLI 端 YAML 解析 + 文件读取（供 createAppBase 的 Skill 回调使用）
// ============================================================================

/**
 * YAML frontmatter 解析器（CLI 端，基于 js-yaml）。
 *
 * 解析失败时返回空对象（与原正则实现行为一致）。
 */
let _yamlLoad: ((input: string, options?: unknown) => unknown) | null = null;

const cliYamlParse = (text: string): unknown => {
  try {
    if (_yamlLoad === null) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      _yamlLoad = require('js-yaml').load as (input: string, options?: unknown) => unknown;
    }
    const result = _yamlLoad!(text);
    return result && typeof result === 'object' ? result : {};
  } catch {
    return {};
  }
};

/**
 * 文件读取 Effect（CLI 端，使用 node:fs/promises + SkillError）。
 *
 * 供 createAppBase 的 skillReadFile 回调使用。
 */
const cliReadFile = (path: string): Effect.Effect<string, SkillError> =>
  Effect.tryPromise({
    try: () => fsReadFile(path, 'utf-8'),
    catch: (e) => SkillError.load(path, `Failed to read skill file ${path}: ${String(e)}`),
  });

// ============================================================================
// buildProviderLayer — 构造 SessionRunnerLLM（P2-3: 直接走 V2 LLMClient 路径）
// ============================================================================

/**
 * 构造 LLM Provider 适配器（SessionRunnerLLM）。
 *
 * P2-3: 替代旧路径 createProviderFromConfig + 提取 LLMProviderService + adaptLLMProvider
 * 三步链，改为 makeRunnerProvider 一步直接构造 V2 LLMClient → SessionRunnerLLM。
 *
 * @param config 应用配置（含 providerType / apiKey / baseUrl / model / providerName）
 * @returns SessionRunnerLLM 适配器（Provider 别名）
 */
async function buildProviderLayer(config: AppConfig): Promise<Provider> {
  const providerConfig: ProviderConfig = {
    type: config.providerType,
    // apiKey 明文传递给 ProviderConfig
    apiKey: config.apiKey,
    baseUrl: config.baseUrl,
  };
  return await Effect.runPromise(
    makeRunnerProvider(providerConfig, {
      model: config.model,
      provider: config.providerName,
      maxTokens: 8192,
    }),
  );
}

// ============================================================================
// createApp — 组装所有组件
// ============================================================================

/**
 * 创建 CLI 应用运行时。
 *
 * unify-entry-layer-v1: 改用 createAppBase 统一装配层。
 *
 * 装配流程:
 * 1. buildProviderLayer — CLI 特有：从 config 创建 LLM Provider 适配器
 * 2. createAppBase — 统一装配：全部工具+服务（builtin V2 + extended + advanced
 *    + 7 Service + LocationRegistry + Security + Audit）
 * 3. 从 baseLayer 提取完整同步 ToolRegistry（LocationRegistry.list + makeToolRegistryFromV2）供 AgentLoop 使用
 * 4. makeAgentLoopLive — CLI 特有：AgentLoop Layer
 * 5. Layer.mergeAll(baseLayer, agentLayer, AgentEventBusLive)
 *
 * @param config 应用配置
 * @returns AppRuntime（config + fullLayer + display + toolRegistry）
 */
export async function createApp(config: AppConfig): Promise<AppRuntime> {
  // 1. CLI 特有: LLM Provider 适配器
  const provider = await buildProviderLayer(config);

  // 2. CLI 特有: 流式显示
  const display = createStreamingDisplay({
    verbose: config.verbose,
    noColor: !process.stdout.isTTY,
  });

  // 3. createAppBase 统一装配（全部工具+服务）
  //    传入 CLI 特有配置：subAgentProvider + skill 回调（js-yaml）+ workspaceRoot
  const baseLayer = await createAppBase({
    dbUrl: resolveDbUrl('codepilot.db'),
    skipMigrations: false,
    workspaceRoot: config.workspace ?? process.cwd(),
    securityWorkspaceRoot: config.workspace ?? process.cwd(),
    subAgentProvider: provider,
    skillReadFile: cliReadFile,
    skillYamlParse: cliYamlParse,
  });

  // 4. 提取完整同步 ToolRegistry（供 AgentLoop 使用）
  // Task 1.8 (codebase-deep-slim-v2): 原 extractFullToolRegistry 辅助函数已删除，
  // 直接通过 LocationRegistry.list() + makeToolRegistryFromV2 获取 V2 工具桥接。
  // 显式 ToolRegistry 类型注解避免 as any 导致 Promise<unknown> 推断。
  const toolRegistry: ToolRegistry = await Effect.runPromise(
    Effect.gen(function* () {
      const registry = yield* LocationRegistry;
      const tools = yield* registry.list();
      return makeToolRegistryFromV2(tools);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }).pipe(Effect.provide(baseLayer as any), Logger.withMinimumLogLevel(LogLevel.Error)) as any,
  );

  // 4a. 构建已填充的 ToolRegistryService Layer
  // Task 1.5 修复：ToolExecutorServiceLive 通过 ToolRegistryService 查找工具，
  // 但 ToolRegistryLive 初始为空。需将 V2 桥接的 stub ToolDefinition 注册到
  // ToolRegistryService，使工具执行路径能找到工具。
  function makeFilledToolRegistryLayer(
    tools: ReadonlyArray<ToolDefinition>,
  ): Layer.Layer<ToolRegistryService> {
    const registration = Layer.effectDiscard(
      Effect.gen(function* () {
        const registry = yield* ToolRegistryService;
        yield* Effect.forEach(tools, (tool) =>
          registry.register(tool).pipe(
            Effect.catchAllCause((cause) =>
              Effect.logWarning(`[cli] ToolRegistryService register failed: ${tool.name}`, cause),
            ),
          ),
        );

      }),
    ).pipe(Layer.provide(ToolRegistryLive));
    return Layer.mergeAll(ToolRegistryLive, registration);
  }

  // 5. CLI 特有: AgentLoop Layer（SecurityLive/TelemetryNoopLive 已由 createAppBase 装配）
  const agentLayer = makeAgentLoopLive({
    provider,
    toolRegistry,
    uiCallback: display,
    modelId: config.model,
    maxToolCallsPerTurn: config.maxToolCallsPerTurn,
    maxIterations: config.maxIterations,
    autoMode: config.autoMode,
    enableCompaction: config.enableCompaction,
    workdir: config.workspace,
  });

  // Task 3.1 修复：将 makeFilledToolRegistryLayer 显式加入 mergeAll，确保
  // ToolRegistryService 被暴露到 Context。此前仅用 Layer.provide(ToolExecutorServiceLive, ...)
  // 包裹，导致 ToolRegistryService 仅作为内部依赖使用，未进入最终 Layer 输出，
  // 使 ToolExecutorService.execute 运行时 yield* ToolRegistryService 失败。
  const filledRegistryLayer = makeFilledToolRegistryLayer(toolRegistry.list());

  // 6. mergeAll: baseLayer + agentLayer + AgentEventBusLive
  // Task 1.5 (codebase-deep-slim-v2): 注入 ToolExecutorServiceLive 激活 V2 路径
  // （baseLayer 已提供 LocationRegistry + SecurityService 满足其依赖）。
  // 配合 Task 1.2 的 executeTool 闭包 Effect.serviceOption(ToolExecutorService)，
  // 生产路径不再 fallback 到 V1 def.execute。
  const fullLayer = Layer.mergeAll(
    baseLayer,
    Layer.provide(agentLayer, Layer.mergeAll(baseLayer, AgentEventBusLive)),
    AgentEventBusLive,
    filledRegistryLayer,
    Layer.provide(ToolExecutorServiceLive, filledRegistryLayer),
  ) as unknown as Layer.Layer<AgentLoopService | AgentSessionStore | AgentBus, unknown, never>;

  return { config, layer: fullLayer, display, toolRegistry };
}

// ============================================================================
// 辅助：从 CliArgs 构造 AppConfig
// ============================================================================

import type { CliArgs } from './args';

export function configFromArgs(args: CliArgs): AppConfig {
  const providerName = args.provider ?? process.env.CODEPILOT_PROVIDER ?? 'anthropic';
  // 已知 ProviderType 直接使用，其余映射为 openai-compat（如 openai/sensenova/deepseek 等）
  const KNOWN_PROVIDER_TYPES: ReadonlySet<string> = new Set([
    'anthropic',
    'openai-compat',
    'google-ai',
    'grok',
    'openrouter',
  ]);
  const providerType: ProviderType = KNOWN_PROVIDER_TYPES.has(providerName)
    ? (providerName as ProviderType)
    : 'openai-compat';
  const apiKey =
    args.apiKey ??
    process.env.CODEPILOT_API_KEY ??
    process.env.ANTHROPIC_API_KEY ??
    process.env.OPENAI_API_KEY ??
    '';

  // 根据 provider 设置默认 baseUrl 和 model
  const defaults = PROVIDER_DEFAULTS[providerName] ?? PROVIDER_DEFAULTS['openai-compat']!;
  const baseUrl =
    process.env.CODEPILOT_BASE_URL ??
    process.env[`${providerName.toUpperCase()}_BASE_URL`] ??
    defaults.baseUrl;
  const model = args.model ?? process.env.CODEPILOT_MODEL ?? defaults.model;

  return {
    providerType,
    // 命令行/环境变量读取的明文 apiKey
    apiKey: apiKey,
    model,
    providerName,
    baseUrl,
    workspace: args.workspace ?? process.cwd(),
    verbose: args.verbose,
    autoMode: args.auto ?? args.noApprove,
    enableCompaction: !args.noCompaction,
  };
}

// ============================================================================
// Provider 默认配置
// ============================================================================

const PROVIDER_DEFAULTS: Record<string, { readonly baseUrl: string; readonly model: string }> = {
  anthropic: {
    baseUrl: 'https://api.anthropic.com',
    model: 'claude-3-5-sonnet-20241022',
  },
  'openai-compat': {
    baseUrl: process.env.OPENAI_BASE_URL ?? 'https://api.openai.com',
    model: 'gpt-4o',
  },
  openai: {
    baseUrl: 'https://api.openai.com',
    model: 'gpt-4o',
  },
  sensenova: {
    baseUrl: 'https://token.sensenova.cn/v1',
    model: 'sensenova-6.7-flash-lite',
  },
};
