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
- `@codepilot/llm` — LLM adapters: 9+ providers (1 config-driven) + retryEffect (指数退避重试) + unified types (incl. ProviderResponse) (deps: shared)
- `@codepilot/tool` — Tool framework only: types, registry, executor, service, schema, question, truncate (deps: security)
- `@codepilot/db` — Database layer: Drizzle ORM schema, migrations, DrizzleDbService (0 @codepilot deps)
- `@codepilot/shared` — Cross-end shared UI utilities & types: ui-types / types / props / utils / stream / diff (extracted from former tui/desktop duplicates; 0 @codepilot deps, peer: solid-js)
- `@codepilot/core` — Core domain: AgentLoop, session, provider, config, commands, git, hooks, subagent, context, memory, repomap, skill, plugin, telemetry, **all tool implementations** (builtin + advanced + extended), **server adapter** (`server-adapter.ts` bridges core/db Services to server's Service Tags), **14 Schema modules** in `core/src/schema/` (deps: tool + llm + security + mcp + db + server)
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
llm → shared
db → (external only: drizzle-orm, libsql)
shared → (external only: solid-js peerDependency)
tui → shared
server → (external only: effect)
```

> **Note**: `server` is a pure HTTP framework (zero @codepilot business deps, external-only: `effect`). Business capabilities are exposed via 5 local Service Tags in `server/src/services.ts`; `core/src/server-adapter.ts` provides `ServerAdapterLive` that bridges core/db Services (`SessionStore` / `AgentLoopService` / `ConfigManager` / `LLMProviderRegistry` / `ToolRegistryService` / `DrizzleDbService`) to those Tags. Callers (`cli/src/commands/server.ts`, `desktop/src/sidecar-layer.ts`) merge `ServerAdapterLive` into fullLayer before calling `createServer(layer)`.

No unintentional circular dependencies in `core/src` (P0-C resolved the 5 clusters: tool-framework<->mcp-client, session/runner/llm, memory/system-context, http-server/handlers<->server, subagent/coordinator chain).

**Intentional exemption — `bash-ast` module**: `packages/core/src/tools/builtin/bash-ast/` contains 7 deliberate cycles between mutually-recursive AST walkers (`api.ts` <-> `walker.ts` <-> `walker-redirects.ts` <-> `walker-primitives.ts` / `semantics.ts` / `dangerous-patterns.ts` / `parser-loader.ts`). These are inherent to the recursive-descent AST traversal pattern and are explicitly exempted from the no-circular-dependency rule.

**Known cycles outside `core/src`** (not in P0-C scope, tracked separately): `llm/src/client/` (3), `llm/src/route/protocols/` (4), `shared/src/image/` (1).

## Code Conventions
- All errors use `Schema.TaggedError`
- All services use `Context.Tag("Name")<Self, Interface>()` pattern
- All Live implementations use `Layer.effect` / `Layer.scoped`
- Service dependencies assembled via `Layer.mergeAll`
- Long-lived resources managed via `Effect.scoped` + `Effect.addFinalizer`
- Async coordination via `Queue.dropping` + `Stream.takeUntilEffect`
- All Effect API calls must declare error channel type
- `Context.Tag` identifiers must be unique across entire project
  - 例外：跨包 Context.Tag 重名共享模式见 [ADR-011](docs/adr/011-cross-package-context-tag-sharing.md)，限定 4 个适用条件（循环依赖约束 + 可选消费 + 结构化子集 + 行为契约一致）

## Key Patterns
- AgentLoop: `AgentLoopService.run()` returns `Effect<Stream<AgentEvent>>`
- SessionStore: 7 methods via Drizzle ORM (SQLite)
- Security: 3-layer model (Sandbox → CommandFilter → ApprovalManager) + SSRF
- Provider: All return `Effect.Stream<AgentEvent>` via typed events
- Tool: Framework in `@codepilot/tool`, **all implementations** in `@codepilot/core/src/tools/` (builtin/ + advanced + extended)
- BuiltinToolsLayer: Defined in `@codepilot/core/src/tools/`, NOT in `@codepilot/tool`（实际为 V2 Layer：`BuiltinToolsV2Layer` / `makeAdvancedToolsV2Layer` / `ExtendedToolsV2Layer`；`MultiAgentToolsV2Layer` 已随 multi-agent 工具集删除——v3 Phase 5）
- ProviderResponse: Single source of truth in `@codepilot/llm/src/types.ts`
- V2 为唯一生产路径（codebase-deep-slim-v3 阶段 6 P4 完成后）：V2 SessionRunner 承担全部 provider 生产调用；V1 `BuiltinToolsLayer` / `AdvancedToolsLayer` / `ExtendedToolsLayer` 已删除；`v2-bridge.ts`（`toLegacyToolContext` / `makeV2FromLegacy` / `toolDefinitionToV2`）为 V2 工具构造的核心适配层，ADR-009 阶段 5 已完成（7 处 `TODO(v2-migration)` 占位全部删除，caller 通过 `AgentLoopConfig.workdir` / `SessionRunnerConfig.workdir` 透传真实 agentID/messageID/workdir，fallback 保留为防御性 default）
- OpenAI 兼容 Provider：9 个薄 wrapper 合并为 1 个 config-driven provider（`OPENAI_COMPAT_PRESETS`），`createProviderFromConfig` 通过配置表分发

## Deleted Modules
> See [docs/slim-history.md](docs/slim-history.md) for deletion/merge history.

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
