// @codepilot/core — 核心域入口
//
// Task P1-4: Replaced `export *` with curated explicit exports.
// Only symbols consumed by external packages (cli/desktop) + core integration tests
// are re-exported. Internal core code imports directly from ./xxx sub-paths.
//
// Modules NO LONGER re-exported (zero external @codepilot/core consumers):
// - ./commands: deleted (codebase-deep-slim-v4 Wave 1 — cli has own CommandRegistryLive in cli/src/commands/effect-registry.ts)
// - ./lsp: deleted (Task 6.7 — LSP 模块整体移除)
// - ./scheduler: deleted (Task 6.7 — scheduler 模块整体移除)
// - ./utils/question: redundant re-export from @codepilot/tool (QuestionLive already exported above)

// ── 子包 curated re-export（仅导出外部消费者需要的符号）──
export {
  ToolRegistryLive,
  ToolRegistryService,
  ToolExecutorServiceLive,
  QuestionLive,
  type ToolContext,
} from '@codepilot/tool';
export { McpClientLive, McpClientService } from '@codepilot/mcp';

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
export { TelemetryNoopLive, AuditLogServiceLive } from './telemetry';

// ./tools (cli/commands/server.ts + desktop/sidecar-layer.ts + core/integration-test/tool-execution.test.ts)
// Task 1.7 (codebase-deep-slim-v2): V1 Layer (BuiltinToolsLayer/AdvancedToolsLayer/ExtendedToolsLayer)
// + V1 数组 (allBuiltins) 已删除，统一导出 V2 Layer。
export {
  BuiltinToolsV2Layer,
  makeAdvancedToolsV2Layer,
  ExtendedToolsV2Layer,
} from './tools';

// ./config (cli/commands/server.ts + desktop/sidecar-layer.ts + desktop/sidecar-handlers.ts)
// Task P1-C fix: makeSecretStr 供 e2e-test/cli-flow.test.ts 通过 ../src 导入使用
// (schema.ts re-export from @codepilot/security, 此处 curated 导出)
export {
  ConfigManager,
  ConfigManagerLive,
  ConfigOverrideStore,
  ConfigOverrideStoreLive,
  makeSecretStr,
} from './config';

// ./context (core/integration-test/context-compression.test.ts + core-paths.test.ts 通过 ../src 导入)
// Task P1-C fix: 补回 P1-C 遗漏的 context 模块 curated 导出。
// 仅导出 integration-test 实际消费的符号；其他 context 内部符号仍从 ./context/* 直接导入。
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

// ./runtime (cli/app.ts + desktop/sidecar-layer.ts: createAppBase, resolveDbUrl)
export { createAppBase, resolveDbUrl } from './runtime';

// ── 显式 re-export ──
export {
  adaptLLMProviderToRunner,
  makeRunnerProvider,
} from './agent/llm-adapter';
export { makeToolRegistryFromV2 } from './agent/tool-registry-adapter';

// ── Server 适配层（server-decouple-pure-v1）──
// 把 core/db Service 桥接到 @codepilot/server 的 Service Tag。
// 调用方（cli/desktop）在调用 createServer 前把 ServerAdapterLive merge 进 fullLayer。
export {
  ServerAdapterLive,
  ServerSessionStoreLive,
  ServerAgentRunnerLive,
  ServerConfigStoreLive,
  ServerProviderRegistryLive,
  ServerToolRegistryLive,
} from './server-adapter';

// ── V2 LocationRegistry（Task 8/11: V2 工具注册表，接通 opaque Tool V2）──
// core-internal-cleanup-v1 D6-A: 从 ./tool/location-registry 合并到 ./tools/registry/
export {
  LocationRegistry,
  LocationRegistryLive,
} from './tools/registry';

// Task 4.3: 以下 re-export 已移除（零外部引用，内部代码直接从源文件导入）：
// - ToolSearchService / ToolSearchLive / ToolSearchError + 工具函数（./tools/tool-search）
// - ProviderConfig / ProviderType / ThinkingConfig（re-export from @codepilot/llm，canonical home 已提供）
// - hasUltrathinkKeyword / modelSupportsThinking 等 thinking 触发函数（re-export from @codepilot/llm）

// ── Namespace exports（保留：消费者通过 namespace 访问，改为显式导出需配套修改 cli/desktop 调用方，超出 P1-4 范围）──
// ./provider — desktop/sidecar-entry.ts + sidecar-rpc.test.ts + sidecar-e2e.test.ts + llm-adapter.ts + cli/commands/server.ts (coreProvider)
// ./agent — cli + desktop 多处（agent/index.ts 已在 P1-5 curated 为显式导出）
// @codepilot/security — cli/repl.ts + commands/config.ts + commands/server.ts (PinnedDnsLive/SecurityLive)
// ./git — cli/commands/{review,misc,gh}.ts (alias gitMod)
export * as provider from './provider';
export * as agent from './agent';
export * as security from '@codepilot/security';
export * as git from './git';
