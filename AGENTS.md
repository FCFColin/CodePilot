# CodePilot CLI

## Tech Stack
- TypeScript 5.6 + ESM (strict mode, ES2022 target)
- Effect-TS 3.21 (Layer/Effect/Context/Schema/Stream/Ref/Queue)
- Drizzle ORM 0.45 + libsql/SQLite (19 tables)
- OpenTUI 0.4 (@opentui/core + @opentui/solid) + SolidJS 1.9
- Bun 1.3+ (primary runtime) + Node.js 26+ (Electron sidecar)
- tsup for builds, bun:test for testing

## Commands
- Build: `bun run build`
- Test: `bun run test`
- Lint: `bun run lint` (tsc --noEmit)
- Dev: `bun run dev`
- Clean: `bun run clean`

## Package Dependencies
- `@codepilot/core` — Domain: AgentLoop, tools, security, context, session, providers, DB, telemetry
- `@codepilot/llm` — LLM adapters (OpenAI-compat, Anthropic) + resilience (circuit-breaker, failover, rate-limit)
- `@codepilot/cli` — CLI entry point (app.ts composes root Layer)
- `@codepilot/tui` — SolidJS component tree + OpenTUI renderer + fallback renderer
- `@codepilot/desktop` — Electron shell (main/preload/renderer)
- Dependency direction: `cli`/`desktop` → `core` + `llm` + `tui`; `core` → `llm`

## Code Conventions
- All errors use `Schema.TaggedError` (NOT `Data.TaggedError` or class extends Error)
- All services use `Context.Tag("Name")<Self, Interface>()` pattern
- All Live implementations use `Layer.effect` / `Layer.scoped` (NOT `Layer.succeed` for services with side effects)
- Service dependencies assembled via `Layer.mergeAll` (NOT `Layer.provide`)
- Long-lived resources managed via `Effect.scoped` + `Effect.addFinalizer`
- Async coordination via `Queue.dropping` + `Stream.takeUntilEffect`
- Error swallowing must use `Effect.catchAllCause((cause) => Effect.logError(msg, cause))`
- All Effect API calls must declare error channel type
- Test live implementations use `TestLive` Layer naming convention
- `Context.Tag` identifiers must be unique across entire project

## Key Patterns
- AgentLoop: `AgentLoopService.run()` returns `Effect<Stream<AgentEvent>, never, SessionStore | AgentEventBus>`
- SessionStore: 7 methods (append/list/get/update/delete/archive/restore) via Drizzle ORM
- Security: 3-layer model (Sandbox validatePath/validateCommand → CommandFilter → ApprovalManager)
- Context: SystemContextProvider with key/load()/render() interface
- Provider: All return `Effect.Stream<AgentEvent>` via typed events

## Boundaries
- Never commit .env files or secrets
- Never add dependencies without checking bundle size
- Ask before modifying database schema
- Always run tests before committing
- All external operations must go through AgentLoop tool path
- All HTTP requests must go through SSRF validation
- All paths must go through sandbox.validatePath
- No bare SQL strings — use Drizzle ORM only