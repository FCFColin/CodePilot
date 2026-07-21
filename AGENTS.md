# CodePilot CLI

## Tech Stack
- TypeScript 5.6 + ESM (strict mode, ES2022 target)
- Effect-TS 3.21 (Layer/Effect/Context/Schema/Stream/Ref/Queue)
- Drizzle ORM 0.45 + libsql/SQLite
- OpenTUI 0.4 (@opentui/core + @opentui/solid) + SolidJS 1.9
- Bun 1.3+ (primary runtime) + Node.js 26+ (Electron sidecar)
- tsup for builds, bun:test for testing

## Commands
- Build: `bun run build`
- Test: `bun run test`
- Lint: `bun run lint` (tsc --noEmit)
- Dev: `bun run dev`
- Clean: `bun run clean`

## Package Structure (11 packages)
- `@codepilot/security` — Security: sandbox, command filter, approval, SSRF, secret (0 @codepilot deps)
- `@codepilot/llm` — LLM adapters: 7+ providers + resilience (CircuitBreaker, RateLimiter) + unified types (incl. ProviderResponse) (deps: shared)
- `@codepilot/tool` — Tool framework only: types, registry, executor, service, schema, question, truncate (deps: security)
- `@codepilot/db` — Database layer: Drizzle ORM schema, migrations, DrizzleDbService (0 @codepilot deps)
- `@codepilot/shared` — Cross-end shared UI utilities & types: ui-types / types / props / utils / stream / diff (extracted from former tui/desktop duplicates; 0 @codepilot deps, peer: solid-js)
- `@codepilot/core` — Core domain: AgentLoop, session, provider, config, commands, git, hooks, subagent, context, memory, repomap, skill, plugin, telemetry, protocol, **all tool implementations** (builtin + advanced + extended), **server adapter** (`server-adapter.ts` bridges core/db Services to server's Service Tags), **16 Schema modules** in `core/src/schema/` (deps: tool + llm + security + mcp + db + server)
- `@codepilot/mcp` — MCP client + MCP tool implementation (deps: tool, security)
- `@codepilot/cli` — CLI entry point (app.ts composes root Layer + REPL) (deps: core + llm + server + tui)
- `@codepilot/tui` — Terminal UI: SolidJS + OpenTUI renderer (deps: shared)
- `@codepilot/desktop` — Electron shell + 完整 SolidJS UI（main/preload/sidecar + UI 组件库 button/... + 18 语言 i18n 合并为单文件 dictionaries.ts + pages 系统 + shared 组件层 DiffViewer/MarkdownRenderer/...）(deps: core + llm + server + shared + db)
- `@codepilot/server` — Pure HTTP server framework (zero @codepilot business deps): native http + hand-written routes + SSE + Auth/CORS. Business capabilities exposed via 5 local Service Tags (`ServerSessionStore` / `ServerAgentRunner` / `ServerConfigStore` / `ServerProviderRegistry` / `ServerToolRegistry`); callers inject adapter Layer via `createServer(layer)` (deps: external only — effect)


## Dependency Direction
```
cli → core + llm + server + tui
desktop → core + llm + server + shared + db
core → tool + llm + security + mcp + db + server
tool → security
mcp → tool + security
db → (external only: drizzle-orm, libsql)
shared → (external only: solid-js peerDependency)
tui → shared
server → (external only: effect)
```

> **Note**: `server` is a pure HTTP framework (zero @codepilot business deps, external-only: `effect`). Business capabilities are exposed via 5 local Service Tags in `server/src/services.ts`; `core/src/server-adapter.ts` provides `ServerAdapterLive` that bridges core/db Services (`SessionStore` / `AgentLoopService` / `ConfigManager` / `LLMProviderRegistry` / `ToolRegistryService` / `DrizzleDbService`) to those Tags. Callers (`cli/src/commands/server.ts`, `desktop/src/sidecar-layer.ts`) merge `ServerAdapterLive` into fullLayer before calling `createServer(layer)`.

No circular dependencies.

## Code Conventions
- All errors use `Schema.TaggedError`
- All services use `Context.Tag("Name")<Self, Interface>()` pattern
- All Live implementations use `Layer.effect` / `Layer.scoped`
- Service dependencies assembled via `Layer.mergeAll`
- Long-lived resources managed via `Effect.scoped` + `Effect.addFinalizer`
- Async coordination via `Queue.dropping` + `Stream.takeUntilEffect`
- All Effect API calls must declare error channel type
- `Context.Tag` identifiers must be unique across entire project

## Key Patterns
- AgentLoop: `AgentLoopService.run()` returns `Effect<Stream<AgentEvent>>`
- SessionStore: 7 methods via Drizzle ORM (SQLite)
- Security: 3-layer model (Sandbox → CommandFilter → ApprovalManager) + SSRF
- Provider: All return `Effect.Stream<AgentEvent>` via typed events
- Tool: Framework in `@codepilot/tool`, **all implementations** in `@codepilot/core/src/tools/` (builtin/ + advanced + extended)
- BuiltinToolsLayer: Defined in `@codepilot/core/src/tools/`, NOT in `@codepilot/tool`（实际为 V2 Layer：`BuiltinToolsV2Layer` / `makeAdvancedToolsV2Layer` / `ExtendedToolsV2Layer` / `MultiAgentToolsV2Layer`）
- ProviderResponse: Single source of truth in `@codepilot/llm/src/types.ts`
- V2 为唯一生产路径（codebase-deep-slim-v3 阶段 6 P4 完成后）：V2 SessionRunner 承担全部 provider 生产调用；V1 `BuiltinToolsLayer` / `AdvancedToolsLayer` / `ExtendedToolsLayer` 已删除；`v2-bridge.ts`（`toLegacyToolContext` / `makeV2FromLegacy` / `toolDefinitionToV2`）为 V2 工具构造的核心适配层，ADR-009 阶段 5 已完成（7 处 `TODO(v2-migration)` 占位全部删除，caller 通过 `AgentLoopConfig.workdir` / `SessionRunnerConfig.workdir` 透传真实 agentID/messageID/workdir，fallback 保留为防御性 default）
- OpenAI 兼容 Provider：9 个薄 wrapper 合并为 1 个 config-driven provider（`OPENAI_COMPAT_PRESETS`），`createProviderFromConfig` 通过配置表分发

## Deleted Modules (no longer exists)
- `core/src/acp/` — ACP protocol (deleted, zero external references)
- `core/src/location/` — Location abstraction (deleted, zero external references)
- `core/src/pty/` — PTY module (deleted, zero external references)
- `core/src/event/` — EventV2 persistence (deleted, zero external references)
- `llm/src/protocol.ts` — LLM Protocol abstraction (deleted, zero external references)
- `packages/session-ui/` — Session UI shared package (deleted, desktop has own shared/)
- `core/src/provider/provider-layers-shared.ts` — Unused shared metadata (deleted)
- `security/src/permission-v2.ts` — Permission V2 system (deleted, using evaluator+ruleset)
- `security/src/permission-engine.ts` — Permission Engine (deleted, using evaluator+ruleset)

### codebase-deep-slim-v1 新增删除/合并（2026-07-18）
- `core/src/auth/` — OAuth/Keychain/Auth/Mtls/CaCerts/AuthPortable 服务（删除，零引用）
- `core/src/bridge/` — PeerSession/TrustedDevice/WorkSecret/JwtUtils（删除，零引用）
- `core/src/image/` — ImageStoreService（删除，零引用，`shared/image/` 纯函数模块保留）
- `core/src/ide/` — IdeService/vscode-bridge/jetbrains diff（删除，零引用）
- `core/src/session/event-sourced/` — V1 event-sourced session（删除，V2 替代完成）
- `core/src/session/execution/` — V1 session execution（删除，V2 替代完成）
- `core/src/agent/compaction.ts` — V1 CompactionService（删除，`/compact` 命令迁移到 `snip-compaction`）
- `core/src/agent/pipeline.ts` 中 LoopDetector + DOOM_LOOP_CONFIG — 删除（V2 SessionRunner 取代，`pipeline.ts` 文件保留）
- `core/src/agent/plan-mode-v2.ts` — 裁剪至仅 PlanStore（tier/phase/PewterLedger 等增强部分删除，文件保留）
- `core/src/layers/provider-layer.ts` — FailoverProviderService（删除，与 `llm/src/failover.ts` 重复）
- 9 个 OpenAI 兼容 provider 文件（deepseek/openai/groq/lmstudio/mistral/together/grok/openrouter/azure）— 合并为 `openai-compat.ts` 配置表（`OPENAI_COMPAT_PRESETS`）
- `core/src/tools/builtin/bash.ts` + `power-shell.ts` — 合并为 `shell.ts`
- `core/src/tools/builtin/ripgrep.ts` — 合并入 `grep.ts`
- `core/src/tools/web_fetch.ts` — 合并入 `fetch.ts`
- `core/src/tools/builtin/bash-ast.ts` — re-export shim 删除（`bash.ts` 直接 import `bash-ast/`）
- `desktop/src/sidecar-entry-utils.ts` — 合并入 `sidecar-entry.ts`
- `desktop/src/ui/components/` 13 个组件 — avatar/badge/card/checkbox/dialog/icon-button/select/spinner/switch/tabs/tag/toast/tooltip（删除，零引用）
- `desktop/src/renderer/i18n/` 18 个语言文件 — 合并为单文件 `dictionaries.ts`

## Boundaries
- Never commit .env files or secrets
- Never add dependencies without checking bundle size
- Ask before modifying database schema
- Always run tests before committing
- All external operations must go through AgentLoop tool path
- All HTTP requests must go through SSRF validation
- All paths must go through sandbox.validatePath
- No bare SQL strings — use Drizzle ORM only
- ADR-001: Local Noop for CLI/TUI; OTLP allowed for desktop/server with user opt-in; SaaS backends (Sentry/Langfuse/GrowthBook) permanently prohibited
- No backward compatibility shims — direct imports only (e.g. `@codepilot/db` not `core/db`)
- Tool implementations live in `@codepilot/core`, NOT `@codepilot/tool`
- `@codepilot/tool` is framework-only (types, registry, executor, schema)

## 第三方参考项目物理位置（仅参考，不参与构建/索引/搜索）

| 项目 | 物理路径 | 用途 | 关键参考入口 |
|------|----------|------|---------------|
| langcli | `.reference/langcli/` | CLI 对标（TypeScript） | `src/main.tsx`、`src/ink/`（终端能力）、`src/utils/`（工具集）、`src/QueryEngine.ts` |
| opencode | `.reference/opencode/` | IDE 对标（TypeScript） | `packages/core/src/session/runner/`（V2 Session）、`packages/llm/src/llm.ts`（Route LLM）、`packages/core/src/tool/`（opaque Tool） |

**两个目录物理保留在仓库内**，方便 AI 助手与开发者随时查阅对比；**但不参与构建/索引/搜索/版本控制**（已加入 .gitignore / tsconfig exclude / .rgignore）。
