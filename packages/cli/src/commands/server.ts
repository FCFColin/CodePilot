/**
 * Server 模式 — 启动 HTTP Server，提供 REST API + SSE。
 */
import { Effect, Layer } from 'effect';
import {
  agent,
  security,
  provider as coreProvider,
  ToolExecutorServiceLive,
  ToolRegistryLive,
  BuiltinToolsV2Layer,
  makeAdvancedToolsV2Layer,
  ExtendedToolsV2Layer,
  LocationRegistry,
  LocationRegistryLive,
  makeToolRegistryFromV2,
  MemoryLive,
  RepoMapLive,
  McpClientLive,
  SkillRegistryLive,
  SkillError,
  makeSubAgentOrchestratorLive,
  ActiveTrackerLive,
  QuestionLive,
  McpClientService,
  TelemetryNoopLive,
  AuditLogServiceLive,
  ConfigManager,
  ConfigManagerLive,
  ConfigOverrideStoreLive,
  SessionStoreLive,
  ServerAdapterLive,
  makeRunnerProvider,
  createServer,
  type ServerOptions,
} from '@codepilot/core';
import { makeDrizzleDbLive, DrizzleDbError } from '@codepilot/core';
import {
  createProviderFromConfig,
  LLMProvider,
  type ProviderConfig,
  type ProviderType,
} from '@codepilot/llm';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { mkdirSync } from 'node:fs';
import { readFile as fsReadFile } from 'node:fs/promises';
import { load as yamlLoad } from 'js-yaml';
import { validateServerArgs } from '../args';

const { makeAgentLoopLive, AgentEventBusLive } = agent;
const { PinnedDnsLive, SecurityLive } = security;

// ─── Skill 回调（js-yaml + node:fs/promises，与 app.ts 对齐）──────────
//
// makeAdvancedToolsV2Layer 需要 readFile + yamlParse 回调（core 不强行依赖 YAML 库）。
// server 模式与 CLI REPL（app.ts）保持一致：js-yaml 解析 frontmatter，fs/promises 读文件。

const serverYamlParse = (text: string): unknown => {
  try {
    const result = yamlLoad(text);
    return result && typeof result === 'object' ? result : {};
  } catch {
    return {};
  }
};

const serverReadFile = (path: string): Effect.Effect<string, SkillError> =>
  Effect.tryPromise({
    try: () => fsReadFile(path, 'utf-8'),
    catch: (e) => SkillError.load(path, `Failed to read skill file ${path}: ${String(e)}`),
  });

export interface ServerModeOptions {
  readonly host?: string;
  readonly port?: number;
  readonly password?: string;
  readonly provider?: string;
  readonly model?: string;
  readonly apiKey?: string;
  readonly baseUrl?: string;
  readonly workspace?: string;
}

export async function runServer(opts: ServerModeOptions = {}): Promise<void> {
  // P0-D1: 非 localhost 绑定强制要求 --password，否则 exit(1)
  const validation = validateServerArgs({ host: opts.host, password: opts.password });
  if (validation.ok) {
    if (validation.warning) {
      console.warn(validation.warning);
    }
  } else {
    console.error(validation.error);
    process.exit(1);
  }

  const providerName = opts.provider ?? process.env.CODEPILOT_PROVIDER ?? 'anthropic';
  const apiKey =
    opts.apiKey ?? process.env.CODEPILOT_API_KEY ?? process.env.ANTHROPIC_API_KEY ?? '';

  if (!apiKey) {
    process.stderr.write('错误: 未设置 API Key\n');
    process.exit(2);
  }

  // 确定 provider type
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

  const providerConfig: ProviderConfig = {
    type: providerType,
    apiKey,
    baseUrl: opts.baseUrl,
  };

  // 1. LLM Layer（供 LLMProviderRegistry 注册，side-query/commit-gen 等经 Tag 消费）
  const llmLayer = createProviderFromConfig(providerConfig);
  const llmService = await Effect.runPromise(
    Effect.gen(function* () {
      const svc = yield* LLMProvider;
      return svc;
    }).pipe(Effect.provide(llmLayer)),
  );

  // P2-3: SessionRunnerLLM 走 V2 LLMClient 直接路径（替代 adaptLLMProvider 双重适配）
  const provider = await Effect.runPromise(
    makeRunnerProvider(providerConfig, {
      model: opts.model ?? 'claude-3-5-sonnet-20241022',
      provider: providerName,
    }),
  );

  // 2. DB
  const dbPath = process.env.CODEPILOT_DB_PATH ?? join(homedir(), '.codepilot', 'codepilot.db');
  try {
    mkdirSync(dirname(dbPath), { recursive: true });
  } catch {}
  const drizzleDbLayer = makeDrizzleDbLive({ url: `file:${dbPath}` });

  // 3. Tool Registry
  // Task 1.7 (codebase-deep-slim-v2): V1 Layer 已删除，改用 V2 LocationRegistry
  // 获取 V2 ToolV2[]，通过 makeToolRegistryFromV2 桥接为 V1 ToolRegistry 供 AgentLoop 使用。
  const builtinOnlyLayer = Layer.provideMerge(BuiltinToolsV2Layer, LocationRegistryLive);
  const basicToolRegistry = await Effect.runPromise(
    Effect.gen(function* () {
      const registry = yield* LocationRegistry;
      const tools = yield* registry.list();
      return makeToolRegistryFromV2(tools);
    }).pipe(Effect.provide(builtinOnlyLayer)),
  );

  // 4. Advanced tools
  const workspaceRoot = opts.workspace ?? process.cwd();
  const mcpLayer = Layer.provide(McpClientLive({ serverConfigs: {} }), PinnedDnsLive);
  // Task 2.4: SkillToolService 已合并入 SkillService; servicesLayer 直接含 SkillRegistryLive。
  // makeAdvancedToolsV2Layer 接受 skillCallbacks 参数 (readFile + yamlParse)。
  const servicesLayer = Layer.mergeAll(
    MemoryLive({ workspaceRoot }),
    RepoMapLive(),
    mcpLayer,
    SkillRegistryLive,
    makeSubAgentOrchestratorLive({
      provider,
      toolRegistry: basicToolRegistry,
    }),
    ActiveTrackerLive,
    QuestionLive,
  );
  const servicesLayerWithDb = Layer.provide(servicesLayer, drizzleDbLayer);
  // Task 1.7: V1 AdvancedToolsLayer/ExtendedToolsLayer 已删除，改用 V2 Layer。
  // makeAdvancedToolsV2Layer 依赖 7 个 Service（LocationRegistry + 6 业务 Service），
  // servicesLayerWithDb 已提供 6 个业务 Service（含 canonical SkillService），LocationRegistryLive 在 provideMerge 中提供。
  const advancedRegistration = Layer.provide(
    makeAdvancedToolsV2Layer({ readFile: serverReadFile, yamlParse: serverYamlParse }),
    servicesLayerWithDb,
  );
  const fullRegistrationLayer = Layer.provideMerge(
    Layer.mergeAll(BuiltinToolsV2Layer, advancedRegistration, ExtendedToolsV2Layer),
    LocationRegistryLive,
  );

  // Task 1.7: 从 LocationRegistry 获取 V2 ToolV2[]，桥接为 V1 ToolRegistry。
  const toolRegistry = await Effect.runPromise(
    Effect.gen(function* () {
      const registry = yield* LocationRegistry;
      const tools = yield* registry.list();
      return makeToolRegistryFromV2(tools);
    }).pipe(Effect.provide(fullRegistrationLayer)),
  );

  // 5. Agent Layer
  const agentLayer = makeAgentLoopLive({
    provider,
    toolRegistry,
    modelId: opts.model ?? 'claude-3-5-sonnet-20241022',
    maxToolCallsPerTurn: 25,
    maxIterations: 100,
  });

  const securityLayer = SecurityLive({ sandbox: { workspaceRoot } });

  // LLMProviderRegistry — 注册已创建的 llmService（供 ServerAdapterLive 用）
  const providerRegistryLayer = Layer.provide(
    Layer.effect(
      coreProvider.LLMProviderRegistry,
      Effect.gen(function* () {
        const registry = yield* coreProvider.LLMProviderRegistry;
        yield* registry.register(providerName, llmService);
        return registry;
      }),
    ),
    coreProvider.LLMProviderRegistryFallbackLive,
  );

  // server-decouple-pure-v1: fullLayer 需补全 ServerAdapterLive 所需的 Service
  // - ConfigManager
  // - LLMProviderRegistry（注册 llmService）
  // - LocationRegistry（V2 工具注册表，供 ServerToolRegistryLive 桥接）
  // - ServerAdapterLive（把上述 Service 桥接到 server 包的 Service Tag）
  // Task 1.5 (codebase-deep-slim-v2): 注入 ToolExecutorServiceLive 激活 V2 路径
  // （securityLayer 已提供 SecurityService，BuiltinToolsV2Layer+LocationRegistryLive
  // 已提供 LocationRegistry 与工具注册，满足 ToolExecutorServiceLive 全部依赖）。
  // Task 1.7 (codebase-deep-slim-v2): V1 BuiltinToolsLayer+ToolRegistryLive 已删除，
  // 改用 V2 BuiltinToolsV2Layer+LocationRegistryLive。
  const fullLayer = Layer.mergeAll(
    agentLayer,
    Layer.provide(SessionStoreLive, drizzleDbLayer),
    AgentEventBusLive,
    TelemetryNoopLive,
    securityLayer,
    Layer.provide(AuditLogServiceLive, drizzleDbLayer),
    Layer.provide(ConfigManagerLive, ConfigOverrideStoreLive),
    providerRegistryLayer,
    Layer.provideMerge(BuiltinToolsV2Layer, LocationRegistryLive),
    ServerAdapterLive,
    // Task 1.7: ToolExecutorServiceLive 构建期强依赖 ToolRegistryService，用 provideMerge 注入 ToolRegistryLive。
    // ToolRegistryService 为空（V2 工具已通过 BuiltinToolsV2Layer 注册到 LocationRegistry）。
    Layer.provideMerge(ToolExecutorServiceLive, ToolRegistryLive),
  );

  // 6. 启动 HTTP Server
  const serverOpts: ServerOptions = {
    hostname: opts.host ?? '127.0.0.1',
    port: opts.port ?? 0,
    password: opts.password,
  };

  const server = createServer(fullLayer as any, serverOpts);
  await server.start();

  process.stdout.write(`\n`);
  process.stdout.write(`  CodePilot Server\n`);
  process.stdout.write(`  ─────────────────────────────────────\n`);
  process.stdout.write(`  URL:      ${server.url()}\n`);
  process.stdout.write(`  Port:     ${server.port()}\n`);
  process.stdout.write(`  Health:   ${server.url()}/api/health\n`);
  process.stdout.write(`  Events:   ${server.url()}/api/event (SSE)\n`);
  process.stdout.write(`  ─────────────────────────────────────\n`);
  process.stdout.write(`  Press Ctrl+C to stop\n\n`);

  // 优雅关闭
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      process.stdout.write('\n正在关闭...\n');
      server.stop().finally(() => process.exit(0));
    });
  }
}
