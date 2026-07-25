// @codepilot/core — 核心域入口（curated explicit exports）

// ── 子包 curated re-export（仅导出外部消费者需要的符号）──
export {
  ToolRegistryLive,
  ToolRegistryService,
  ToolExecutorServiceLive,
  QuestionLive,
  Tool,
  type ToolContext,
  type ToolDefinition,
  type ToolV2,
} from './tool-framework';
export { McpClientLive, McpClientService } from './mcp-client';

// ── 本地域 curated re-export ──

// ./memory (cli/commands/server.ts: MemoryLive)
export { MemoryLive } from './memory';

// ./repomap (cli/commands/server.ts: RepoMapLive)
export { RepoMapLive } from './repomap';

// ./skill (cli/app.ts + cli/commands/server.ts: SkillError, SkillRegistryLive)
export { SkillError, SkillRegistryLive } from './skill';

// ./plugin (cli/commands/mcp.ts: PluginService / PluginRegistryService / PluginManifestSchema)
export {
  PluginService,
  PluginRegistryService,
  PluginManifestSchema,
} from './plugin';

// ./telemetry (cli/commands/server.ts: TelemetryNoopLive, AuditLogServiceLive)
// P1-4: 导出 TelemetryOtlpLive + TelemetryLive + TelemetryService 供 desktop sidecar-layer 条件装配 OTLP 后端及测试验证。
export {
  TelemetryNoopLive,
  TelemetryOtlpStubLive,
  TelemetryOtlpLive,
  TelemetryLive,
  TelemetryService,
  AuditLogServiceLive,
  querySessionAuditLog,
  type SessionAuditSummary,
} from './telemetry';

// ./tools (cli/commands/server.ts + desktop/sidecar-layer.ts)
export {
  BuiltinToolsV2Layer,
  makeAdvancedToolsV2Layer,
  ExtendedToolsV2Layer,
} from './tools';

// ./config (cli/commands/server.ts + desktop/sidecar-layer.ts + desktop/sidecar-handlers.ts)
export {
  ConfigManager,
  ConfigManagerLive,
  ConfigOverrideStore,
  ConfigOverrideStoreLive,
  makeSecretStr,
} from './config';

// ./context (core/integration-test 通过 ../src 导入)
export { ContextService } from './context/service';
export { ContextTestLive } from './context/layer';
export {
  CompressLLM,
  CompressLLMFallbackLive,
  makeMockCompressLLMLive,
} from './context/compress-llm';
export { COMPRESSION_STRATEGIES, DEFAULT_CONTEXT_CONFIG } from './context/types';

// ./subagent (cli/commands/server.ts + desktop/sidecar-layer.ts)
export { makeSubAgentOrchestratorLive, ActiveTrackerLive } from './subagent';

// ./hook (cli/commands/file.ts: HookService, ALL_HOOK_EVENTS, ALL_HOOK_DOMAINS)
export { HookService, ALL_HOOK_EVENTS, ALL_HOOK_DOMAINS } from './hook';

// ./session (cli/commands/server.ts: SessionStoreLive; desktop: SessionStatusLive, SessionStatusService)
export { SessionStoreLive, SessionStatusLive, SessionStatusService } from './session';

// ./commands (CommandV2 Service 轻量版)
export {
  CommandV2,
  CommandV2Live,
  DuplicateCommand,
  CommandNotFound,
  parseFrontmatter,
  expandInlineCommands,
} from './commands';
export type { CommandInfo, CommandDraft, CommandV2Interface } from './commands';

// ./runtime (cli/app.ts + desktop/sidecar-layer.ts: createAppBase, resolveDbUrl)
export { createAppBase, resolveDbUrl } from './runtime';

// ── 显式 re-export ──
export {
  adaptLLMProviderToRunner,
  makeRunnerProvider,
} from './agent/llm-adapter';
export { makeToolRegistryFromV2 } from './agent/tool-registry-adapter';

// ── Server 适配层 ──
export {
  ServerAdapterLive,
  ServerSessionStoreLive,
  ServerAgentRunnerLive,
  ServerConfigStoreLive,
  ServerProviderRegistryLive,
  ServerToolRegistryLive,
} from './server-adapter';

// ── HTTP Server（原 @codepilot/server 已合并）──
// P1-3: 导出 checkAuth 供 desktop 测试验证 Basic Auth token 守卫行为。
export {
  createServer,
  checkAuth,
  type ServerOptions,
  type HttpServer,
  type HttpRequest,
  type HttpResponse,
  type ServerEvent,
  ServerError,
  ServerSessionStore,
  ServerAgentRunner,
  ServerConfigStore,
  ServerProviderRegistry,
  ServerToolRegistry,
} from './http-server';

// ── V2 LocationRegistry ──
export {
  LocationRegistry,
  LocationRegistryLive,
} from './tools/registry';

// ── Database（原 @codepilot/db 已合并）──
export type { Database } from './database/schema';
export { createDb, runMigrations, createDbWithMigrations } from './database/init';
export * as schema from './database/schema';
export * from './database/schema';
export * from './database/drizzle-db-service';
export * from './database/session-input-helpers';

// ── Namespace exports ──
export * as provider from './provider';
export * as agent from './agent';
export * as security from '@codepilot/security';
export * as git from './git';
