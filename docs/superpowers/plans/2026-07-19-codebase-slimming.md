# CodePilot 代码库瘦身 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix all pre-existing test failures, delete dead code/duplication, and fully implement the Plugin system.

**Architecture:** 6-phase sequential plan. Phase 0-1 are safe deletions/fixes. Phase 2-3 are architectural merges. Phase 4 is V1 cleanup. Phase 5 is Plugin implementation. Each phase ends with a lint+test gate.

**Tech Stack:** TypeScript 5.6, Effect-TS 3.21, Bun 1.3+, Drizzle ORM 0.45

## Global Constraints

- TypeScript strict mode (ES2022 target, Bundler moduleResolution)
- All errors use `Schema.TaggedError`
- All services use `Context.Tag("Name")<Self, Interface>()` pattern
- All Live implementations use `Layer.effect` / `Layer.scoped`
- Run `bun run lint` (tsc --noEmit) after every file change
- Run `bun run test` after each task group
- Never add comments unless asked
- No backward compatibility shims — direct imports only

---

## Phase 0: Fix Pre-existing Test Failures

### Task 0.1: Fix Windows `/tmp/` path in hook lint tests

**Files:**
- Modify: `packages/core/src/hook/__tests__/hook.test.ts`

**Context:** The lint hook tests write temp files to `/tmp/` which doesn't exist on Windows. Need to use `os.tmpdir()` instead.

- [ ] **Step 1: Find the `/tmp/` usages in hook.test.ts**

Run: `rg "/tmp/" "packages/core/src/hook/__tests__/hook.test.ts"` to find exact lines.

- [ ] **Step 2: Add imports and replace `/tmp/` paths**

At the top of `packages/core/src/hook/__tests__/hook.test.ts`, add:

```typescript
import { tmpdir } from "node:os"
import { join } from "node:path"
```

Then replace every occurrence of `'/tmp/` with `join(tmpdir(), ` — for example:

```typescript
// Before
const tmpFile = '/tmp/test-lint-unsupported.txt'
// After
const tmpFile = join(tmpdir(), 'test-lint-unsupported.txt')
```

- [ ] **Step 3: Run the hook tests to verify**

Run: `cd packages/core && bun test src/hook/__tests__/hook.test.ts`
Expected: All tests pass (including the 2 previously failing ones).

- [ ] **Step 4: Commit**

```bash
git add packages/core/src/hook/__tests__/hook.test.ts
git commit -m "fix: use os.tmpdir() in hook lint tests for Windows compatibility"
```

---

### Task 0.2: Fix broken `adaptLLMProvider` imports in 4 test files

**Files:**
- Modify: `packages/core/e2e-test/cli-flow.test.ts`
- Modify: `packages/cli/src/__tests__/llm-adapter.test.ts`
- Modify: `packages/desktop/src/__tests__/sidecar-e2e.test.ts`
- Modify: `packages/desktop/src/__tests__/sidecar-rpc.test.ts`

**Context:** `adaptLLMProvider` was removed from `core/src/index.ts` exports during `codebase-deep-slim-v2`, but 4 test files still import it. The function `adaptLLMProviderToRunner` (V2 equivalent) is still exported. Need to check each file and either migrate to V2 or remove the broken import.

- [ ] **Step 1: Check what each test file imports from core**

Run: `rg "adaptLLMProvider" packages/core/e2e-test/ packages/cli/src/__tests__/ packages/desktop/src/__tests__/`

- [ ] **Step 2: For each file, determine the right fix**

For `cli-flow.test.ts`: Check if it imports `adaptLLMProvider` or `adaptLLMProviderToRunner`. If it imports the V1 name, check if `adaptLLMProviderToRunner` exists in `core/src/index.ts`. If yes, update the import name. If the test actually tests V1 behavior that no longer exists, delete the relevant test sections.

For `llm-adapter.test.ts`: This tests `adaptLLMProviderToRunner` which should still be exported. Check the exact import — it may be importing from `@codepilot/core` which should work if the export exists. If the function was renamed or removed, update accordingly.

For `sidecar-e2e.test.ts` and `sidecar-rpc.test.ts`: These test sidecar RPC, not LLM adaptation. Check if they import `adaptLLMProvider` directly or only use it indirectly. If the import is unused, simply remove it.

- [ ] **Step 3: Apply fixes to each file**

Based on Step 2 analysis, apply the appropriate fix to each file.

- [ ] **Step 4: Run lint to verify no new errors**

Run: `bun run lint`
Expected: Zero errors.

- [ ] **Step 5: Run the 4 affected test files**

Run: `bun test packages/core/e2e-test/cli-flow.test.ts packages/cli/src/__tests__/llm-adapter.test.ts packages/desktop/src/__tests__/sidecar-e2e.test.ts packages/desktop/src/__tests__/sidecar-rpc.test.ts`
Expected: All tests pass.

- [ ] **Step 6: Commit**

```bash
git add packages/core/e2e-test/cli-flow.test.ts packages/cli/src/__tests__/llm-adapter.test.ts packages/desktop/src/__tests__/sidecar-e2e.test.ts packages/desktop/src/__tests__/sidecar-rpc.test.ts
git commit -m "fix: resolve broken adaptLLMProvider imports in 4 test files"
```

---

## Phase 1: Safe Deletions

### Task 1.1: Delete orphan `core/src/utils/question.ts` and fix test import

**Files:**
- Delete: `packages/core/src/utils/question.ts`
- Modify: `packages/core/src/utils/__tests__/question.test.ts` (line 19: change import path)
- Modify: `packages/core/src/constants.ts` (check for duplicate `QUESTION_MAX_ATTEMPTS`)

**Context:** `question.ts` is a 3-line re-export shim from `@codepilot/tool`. `QuestionLive` is already directly exported from `core/src/index.ts`. The test file imports from `../question` which resolves through this orphan.

- [ ] **Step 1: Update test import path**

In `packages/core/src/utils/__tests__/question.test.ts`, change line 19:

```typescript
// Before
} from "../question"

// After
} from "@codepilot/tool"
```

- [ ] **Step 2: Check constants.ts for duplicate**

In `packages/core/src/constants.ts`, `QUESTION_MAX_ATTEMPTS = 100` exists. In `packages/tool/src/question.ts`, `MAX_QUESTION_LENGTH = 2000` exists. These are different constants (attempts vs length), so both are needed. No change needed.

- [ ] **Step 3: Delete the orphan file**

```bash
rm packages/core/src/utils/question.ts
```

- [ ] **Step 4: Run tests to verify**

Run: `bun test packages/core/src/utils/__tests__/question.test.ts`
Expected: All tests pass (import now resolves through `@codepilot/tool`).

- [ ] **Step 5: Run full lint**

Run: `bun run lint`
Expected: Zero errors (no other file imports from `core/src/utils/question`).

- [ ] **Step 6: Commit**

```bash
git add -A packages/core/src/utils/
git commit -m "chore: delete orphan question.ts re-export, fix test import path"
```

---

### Task 1.2: Delete duplicate schemas from `tool/src/schema.ts`

**Files:**
- Modify: `packages/tool/src/schema.ts` (delete lines 283-324, 475-478)
- Modify: `packages/tool/src/index.ts` (check if it re-exports these types)

**Context:** 4 Schema definitions in `tool/src/schema.ts` are duplicated in `core/src/schema/tool-inputs.ts` and not consumed from the `tool` version. These are: `NotebookEditInput`, `PowerShellInput`, `EnterPlanModeInput`, `ExitPlanModeInput` + their type aliases.

- [ ] **Step 1: Verify no consumers import these from @codepilot/tool**

Run: `rg "NotebookEditInput|PowerShellInput|EnterPlanModeInput|ExitPlanModeInput" packages/ --include='*.ts' | grep -v "node_modules" | grep -v "__tests__"`

Expected: Only `tool/src/schema.ts` and `core/src/schema/tool-inputs.ts` appear. No consumer imports from `tool/src/schema.ts` for these types.

- [ ] **Step 2: Delete the duplicate schemas from tool/src/schema.ts**

Remove the 4 Schema definitions (lines ~283-324) and their type aliases (lines ~475-478).

- [ ] **Step 3: Run lint**

Run: `bun run lint`
Expected: Zero errors.

- [ ] **Step 4: Run tool package tests**

Run: `cd packages/tool && bun test`
Expected: All tests pass.

- [ ] **Step 5: Commit**

```bash
git add packages/tool/src/schema.ts
git commit -m "chore: remove 4 duplicate schema definitions from @codepilot/tool"
```

---

### Task 1.3: Delete duplicate files in `tools/` root vs `builtin/`

**Files:**
- Delete: `packages/core/src/tools/api.ts` (root version)
- Delete: `packages/core/src/tools/parser-loader.ts` (root version)
- Delete: `packages/core/src/tools/regex-fallback.ts` (root version)

**Context:** `api.ts`, `parser-loader.ts`, `regex-fallback.ts` exist in both `tools/` (root) and `tools/builtin/`. The builtin versions are the authoritative ones used by V2 Layer registration.

- [ ] **Step 1: Verify builtin versions are the ones registered**

Run: `rg "from.*\./builtin/api|from.*\./builtin/parser-loader|from.*\./builtin/regex-fallback" packages/core/src/tools/`

Expected: Registration files import from `./builtin/` paths.

- [ ] **Step 2: Verify root versions have no independent consumers**

Run: `rg "from.*\./api[\"']|from.*\./parser-loader[\"']|from.*\./regex-fallback[\"']" packages/core/src/tools/ --include='*.ts' | grep -v "builtin/"`

Expected: No results (no file imports from root versions).

- [ ] **Step 3: Delete the root duplicates**

```bash
rm packages/core/src/tools/api.ts packages/core/src/tools/parser-loader.ts packages/core/src/tools/regex-fallback.ts
```

- [ ] **Step 4: Run lint**

Run: `bun run lint`
Expected: Zero errors.

- [ ] **Step 5: Run core tests**

Run: `cd packages/core && bun test`
Expected: All tests pass.

- [ ] **Step 6: Commit**

```bash
git add -A packages/core/src/tools/
git commit -m "chore: delete 3 duplicate tool files (root versions of api/parser-loader/regex-fallback)"
```

---

### Task 1.4: Delete commented-out code in v2-adapter.ts

**Files:**
- Modify: `packages/llm/src/v2-adapter.ts` (delete lines 177-179)

**Context:** 3 lines of commented-out alternative implementation.

- [ ] **Step 1: Read the exact lines**

Read `packages/llm/src/v2-adapter.ts` around lines 175-182 to confirm the commented code.

- [ ] **Step 2: Delete the commented lines**

Remove the 3 commented lines.

- [ ] **Step 3: Run lint**

Run: `bun run lint`
Expected: Zero errors.

- [ ] **Step 4: Commit**

```bash
git add packages/llm/src/v2-adapter.ts
git commit -m "chore: remove commented-out code in v2-adapter.ts"
```

---

### Task 1.5: Remove unused dependencies from `@codepilot/core`

**Files:**
- Modify: `packages/core/package.json` (remove 4 unused deps)

**Context:** `@effect/schema`, `@effect/platform`, `@effect/platform-node`, `@modelcontextprotocol/sdk` have zero imports in `core/src/`.

- [ ] **Step 1: Verify zero imports for each dependency**

Run:
```bash
rg "@effect/schema" packages/core/src/ --include='*.ts'
rg "@effect/platform" packages/core/src/ --include='*.ts' | grep -v "platform-node"
rg "@effect/platform-node" packages/core/src/ --include='*.ts'
rg "@modelcontextprotocol/sdk" packages/core/src/ --include='*.ts'
```

Expected: Zero results for each.

- [ ] **Step 2: Remove from package.json**

In `packages/core/package.json`, remove these 4 lines from `dependencies`:
- `"@effect/platform": "^0.96.2",`
- `"@effect/platform-node": "^0.107.0",`
- `"@effect/schema": "^0.75.5",`
- `"@modelcontextprotocol/sdk": "^1.29.0",`

- [ ] **Step 3: Update lockfile**

Run: `bun install`

- [ ] **Step 4: Run build and test**

Run: `bun run build && bun run test`
Expected: All builds succeed, all tests pass. If any runtime error occurs about missing modules, revert the removal for that specific dependency.

- [ ] **Step 5: Commit**

```bash
git add packages/core/package.json bun.lock
git commit -m "chore: remove 4 unused dependencies from @codepilot/core"
```

---

### Task 1.6: Delete TeammateService (~300 lines of dead code)

**Files:**
- Modify: `packages/core/src/subagent/teammate.ts` (delete TeammateService section, keep other services)
- Modify: `packages/core/src/subagent/index.ts` (remove TeammateService re-export)
- Modify: `packages/core/src/runtime.ts` (remove TeammateService Layer registration)
- Modify: `packages/desktop/src/sidecar-layer.ts` (remove TeammateService Layer registration)

**Context:** TeammateService has zero production consumers (confirmed by P5-8 review). The file contains 4 services: TeammateService, ActiveTrackerService, SubagentRegistryService, TaskStopRegistryService. Only TeammateService is dead; the other 3 are used by coordinator.ts.

- [ ] **Step 1: Identify TeammateService boundaries in teammate.ts**

Read `packages/core/src/subagent/teammate.ts` and identify the exact line range for TeammateService (starts at line ~1 with the comment block, implementation follows). Find where TeammateService ends and ActiveTrackerService begins.

- [ ] **Step 2: Delete TeammateService from teammate.ts**

Remove the TeammateService class definition, its Context.Tag, and all related types/interface. Keep ActiveTrackerService, SubagentRegistryService, TaskStopRegistryService intact.

- [ ] **Step 3: Remove from subagent/index.ts**

In `packages/core/src/subagent/index.ts`, the barrel `export * from "./teammate"` will still export the remaining services. No change needed unless TeammateService is explicitly named in the exports.

- [ ] **Step 4: Remove TeammateService from runtime.ts**

In `packages/core/src/runtime.ts`, find the `teammateLayer` line (line ~201: `const teammateLayer = TeammateServiceLive as AnyLayer`). Remove this line and its reference in the `allLayers` array (line ~286: `teammateLayer`).

Also remove the import of `TeammateServiceLive` from `./subagent/teammate`.

- [ ] **Step 5: Remove TeammateService from desktop sidecar-layer.ts**

In `packages/desktop/src/sidecar-layer.ts`, find and remove any `TeammateServiceLive` Layer registration.

- [ ] **Step 6: Run lint**

Run: `bun run lint`
Expected: Zero errors.

- [ ] **Step 7: Run subagent tests**

Run: `cd packages/core && bun test src/subagent/`
Expected: All tests pass (TeammateService tests should be deleted or skipped).

- [ ] **Step 8: Commit**

```bash
git add -A packages/core/src/subagent/ packages/core/src/runtime.ts packages/desktop/src/sidecar-layer.ts
git commit -m "chore: delete TeammateService (zero production consumers, P5-8 confirmed)"
```

---

## Phase 2: Module-level Cleanup

### Task 2.1: Audit and clean context providers

**Files:**
- Potentially delete: `packages/core/src/context/web.ts`, `directory.ts`, `file.ts`, `diff.ts`, `git.ts`, `search.ts`

**Context:** 6 context providers may not all be registered in the production Layer.

- [ ] **Step 1: Find which providers are registered**

Run: `rg "ContextProvider|contextProvider|provider.*register|registerProvider" packages/core/src/context/ --include='*.ts'`

Read `packages/core/src/context/layer.ts` and `packages/core/src/context/service.ts` to find the provider registration.

- [ ] **Step 2: Cross-reference with enabled_providers config**

In `packages/core/src/config/schema.ts`, `DEFAULT_ENABLED_PROVIDERS` lists: `["environment", "date", "instructions", "memories"]`. These don't map 1:1 to the file-based providers. Determine which providers are actually instantiated.

- [ ] **Step 3: Delete unused providers (if any)**

For each provider confirmed unused, delete the file and remove its import from the barrel/layer.

- [ ] **Step 4: Run lint and tests**

Run: `bun run lint && bun run test`
Expected: Zero new errors/failures.

- [ ] **Step 5: Commit**

```bash
git commit -m "chore: remove unused context providers"
```

---

### Task 2.2: Audit repomap module usage

**Files:**
- `packages/core/src/repomap/` (5 files, ~1,009 lines)

- [ ] **Step 1: Check if RepoMapService is in production Layer**

Run: `rg "RepoMapLive|RepoMapService" packages/core/src/runtime.ts`

- [ ] **Step 2: Check if repomap tool is registered**

Run: `rg "repomap|RepoMap" packages/core/src/tools/index.ts`

- [ ] **Step 3: Decide keep/simplify/delete based on findings**

If both confirmed used → keep. If unused → evaluate deletion.

---

### Task 2.3: Audit hook types for unused event types

**Files:**
- `packages/core/src/hook/types.ts` (418 lines)

- [ ] **Step 1: List all hook event types defined in types.ts**

- [ ] **Step 2: Cross-reference with actual dispatch sites**

Run: `rg "HookEvent\." packages/core/src/hook/ --include='*.ts'`

- [ ] **Step 3: Identify and remove unused event types (if any)**

---

## Phase 3: Architecture Merges

### Task 3.1: Unify `decodeInput` function

**Files:**
- Modify: `packages/tool/src/utils.ts`
- Modify: `packages/core/src/utils.ts`
- Update ~30+ call sites

**Context:** Two versions exist: tool (sync, English errors) and core (async Either, Chinese errors).

- [ ] **Step 1: Decide on unified API**

Recommendation: Keep tool version as canonical (sync, simpler). Core callers that need Either can wrap with `Effect.either`.

- [ ] **Step 2: Merge into tool/src/utils.ts**

- [ ] **Step 3: Update core/src/utils.ts to re-export from tool**

- [ ] **Step 4: Run lint and tests**

---

### Task 3.2: Unify ChatMessage type

**Files:**
- Modify: `packages/tui/src/components/MessageList.tsx` (delete local ChatMessage, import from shared)
- Modify: `packages/tui/src/components/index.ts` (update re-export)

- [ ] **Step 1: Replace local ChatMessage with import from @codepilot/shared**

- [ ] **Step 2: Run lint and tests**

---

### Task 3.3: Unify ToolCallInfo type

**Files:**
- Modify: `packages/desktop/src/renderer/context/Agent.tsx` (delete local ToolCallInfo, import from shared)

- [ ] **Step 1: Replace local ToolCallInfo with import from @codepilot/shared**

- [ ] **Step 2: Run lint and tests**

---

## Phase 4: V1 Legacy Cleanup

### Task 4.1: Migrate CLI/Desktop to V2 LLMClient path

**Files:**
- Modify: `packages/cli/src/app.ts`
- Modify: `packages/desktop/src/llm-adapter.ts`
- Delete: V1 sections of `packages/core/src/agent/llm-adapter.ts`

- [ ] **Step 1: Update CLI to use makeRunnerProvider**
- [ ] **Step 2: Update Desktop to use makeRunnerProvider**
- [ ] **Step 3: Delete V1 adaptLLMProvider from llm-adapter.ts**
- [ ] **Step 4: Delete V1 Provider interface from agent/loop.ts**
- [ ] **Step 5: Run lint and full test suite**

---

## Phase 5: Plugin System Implementation

### Task 5.1: Wire PluginLive into production Layer

**Files:**
- Modify: `packages/core/src/runtime.ts` (add PluginLive to createAppBase)
- Modify: `packages/core/src/index.ts` (export full plugin API)

**Context:** `PluginLive` (defined in `plugin/registry.ts:423`) provides all 3 services. Currently not in any production Layer.

- [ ] **Step 1: Add PluginLive to createAppBase in runtime.ts**

In `packages/core/src/runtime.ts`, add `PluginLive` to the `servicesLayer` merge (around line 228):

```typescript
import { PluginLive } from "./plugin"

// In servicesLayer assembly:
const servicesLayer = Layer.mergeAll(
  MemoryLive({ workspaceRoot }),
  RepoMapLive(),
  SchedulerLiveFull(),
  mcpLayer,
  SkillRegistryLive,
  makeSubAgentOrchestratorLive({ ... }),
  ActiveTrackerLive,
  QuestionLive,
  PluginLive,  // ADD THIS
) as AnyLayer
```

- [ ] **Step 2: Export full plugin API from core/index.ts**

In `packages/core/src/index.ts`, expand the plugin export (currently only `PluginRegistryService`):

```typescript
export {
  PluginLive,
  PluginService,
  PluginRegistryService,
  PluginHostService,
} from "./plugin"
```

- [ ] **Step 3: Run lint**

Run: `bun run lint`
Expected: Zero errors.

- [ ] **Step 4: Run core tests**

Run: `cd packages/core && bun test`
Expected: All tests pass.

- [ ] **Step 5: Commit**

```bash
git add packages/core/src/runtime.ts packages/core/src/index.ts
git commit -m "feat: wire PluginLive into createAppBase production Layer"
```

---

### Task 5.2: Add plugins config to Config schema

**Files:**
- Modify: `packages/core/src/config/schema.ts` (add PluginConfig to Config class)

- [ ] **Step 1: Define PluginConfigSchema**

In `packages/core/src/config/schema.ts`, add before the `Config` class:

```typescript
export class PluginConfigItem extends Schema.Class<PluginConfigItem>("PluginConfigItem")({
  path: Schema.String,
  enabled: req(Schema.Boolean, () => true),
  config: req(Schema.Record({ key: Schema.String, value: Schema.Unknown }), () => ({})),
}) {}

export class PluginConfig extends Schema.Class<PluginConfig>("PluginConfig")({
  enabled: req(Schema.Boolean, () => true),
  plugins: req(Schema.Array(PluginConfigItem), () => []),
}) {}
```

- [ ] **Step 2: Add plugins field to Config class**

In the `Config` class definition, add:

```typescript
plugins: req(PluginConfig, () => new PluginConfig({ enabled: true, plugins: [] })),
```

- [ ] **Step 3: Run lint**

Run: `bun run lint`
Expected: Zero errors.

- [ ] **Step 4: Commit**

```bash
git add packages/core/src/config/schema.ts
git commit -m "feat: add PluginConfig schema to Config"
```

---

### Task 5.3: Implement plugin config loading in config layer

**Files:**
- Modify: `packages/core/src/config/layer.ts` (add plugin loading logic)

**Context:** After config is loaded from YAML/env, iterate `config.plugins.plugins` and call `PluginService.load()` for each enabled plugin.

- [ ] **Step 1: Read config/layer.ts to understand the loading flow**

- [ ] **Step 2: Add plugin loading after config is loaded**

After the config is loaded and merged, if `config.plugins.enabled` is true, iterate `config.plugins.plugins` and for each enabled plugin:

1. Resolve the path (support relative paths, npm package names)
2. Read and parse the manifest (look for `plugin.json` or `manifest.json` in the path)
3. Call `PluginService.load(manifest)`

- [ ] **Step 3: Add error handling**

Plugin loading failures should log a warning but not crash the app (graceful degradation).

- [ ] **Step 4: Run lint and tests**

---

### Task 5.4: Implement `/plugin` CLI commands

**Files:**
- Modify: `packages/cli/src/commands/mcp.ts` (implement plugin subcommands)

**Context:** The `/plugin` command stubs exist but print "not yet implemented". Need to implement `list`, `install`, `uninstall`, `info`.

- [ ] **Step 1: Read the existing plugin command stubs**

Read `packages/cli/src/commands/mcp.ts` around lines 370-420.

- [ ] **Step 2: Implement `/plugin list`**

```typescript
// Query PluginRegistryService.list() and display results
const listHandler = Effect.gen(function* () {
  const registry = yield* PluginRegistryService
  const plugins = yield* registry.list()
  if (plugins.length === 0) {
    return "No plugins installed."
  }
  return plugins.map(p => `${p.manifest.name} v${p.manifest.version} (${p.isLoaded ? 'loaded' : 'registered'})`).join("\n")
})
```

- [ ] **Step 3: Implement `/plugin install <path>`**

```typescript
// Read manifest from path, call PluginService.load()
const installHandler = (path: string) => Effect.gen(function* () {
  const pluginService = yield* PluginService
  // Read plugin.json/manifest.json from path
  const manifestPath = join(path, "plugin.json")
  const content = yield* Effect.tryPromise({
    try: () => readFile(manifestPath, "utf-8"),
    catch: () => new Error(`No plugin.json found at ${path}`)
  })
  const manifest = JSON.parse(content) as PluginManifest
  yield* pluginService.load(manifest)
  return `Plugin ${manifest.name} installed successfully.`
})
```

- [ ] **Step 4: Implement `/plugin uninstall <name>`**

```typescript
const uninstallHandler = (name: string) => Effect.gen(function* () {
  const registry = yield* PluginRegistryService
  const removed = yield* registry.unregister(name)
  return removed ? `Plugin ${name} uninstalled.` : `Plugin ${name} not found.`
})
```

- [ ] **Step 5: Implement `/plugin info <name>`**

```typescript
const infoHandler = (name: string) => Effect.gen(function* () {
  const registry = yield* PluginRegistryService
  const inst = yield* registry.get(name)
  if (inst === null) return `Plugin ${name} not found.`
  const m = inst.manifest
  return [
    `Name: ${m.name}`,
    `Version: ${m.version}`,
    `Description: ${m.description}`,
    `Entry: ${m.entry_point}`,
    `Capabilities: ${Object.entries(m.capabilities).filter(([,v]) => v).map(([k]) => k).join(", ")}`,
    `Status: ${inst.isLoaded ? 'loaded' : 'registered'}`,
  ].join("\n")
})
```

- [ ] **Step 6: Wire handlers into the command registry**

- [ ] **Step 7: Run lint and tests**

---

### Task 5.5: Integration test for plugin system

**Files:**
- Create or modify: `packages/core/integration-test/plugin-integration.test.ts`

- [ ] **Step 1: Create a minimal test plugin manifest + module**

```typescript
const testManifest: PluginManifest = {
  name: "test-plugin",
  version: "1.0.0",
  description: "Test plugin",
  entry_point: "",  // No actual module needed for registry test
  capabilities: { transform_system_prompt: true },
  provider_ids: [],
  model_ids: [],
  hook_timeout_ms: 5000,
}
```

- [ ] **Step 2: Write test for plugin load → list → unregister flow**

- [ ] **Step 3: Write test for PluginHostService.transformSystemPrompt**

- [ ] **Step 4: Run the integration test**

---

## Phase 6: Question Cleanup + Final Verification

### Task 6.1: Verify Question functionality is fully wired

**Context:** Question functionality is already complete and working. The orphan `question.ts` was deleted in Task 1.1. This task verifies the end-to-end flow is intact.

- [ ] **Step 1: Verify QuestionLive is in createAppBase**

Run: `rg "QuestionLive" packages/core/src/runtime.ts`
Expected: Found in servicesLayer assembly (line ~239).

- [ ] **Step 2: Verify ask_user_question tool is registered**

Run: `rg "ask_user_question|AskUserQuestion" packages/core/src/tools/index.ts`
Expected: Found in makeAdvancedToolsV2Layer.

- [ ] **Step 3: Run question tests**

Run: `cd packages/core && bun test src/utils/__tests__/question.test.ts`
Expected: All tests pass.

- [ ] **Step 4: Verify no remaining references to deleted question.ts orphan**

Run: `rg "from.*utils/question" packages/ --include='*.ts'`
Expected: Zero results.

---

### Task 6.2: Full test suite verification

- [ ] **Step 1: Run full lint**

Run: `bun run lint`
Expected: Zero errors.

- [ ] **Step 2: Run full test suite**

Run: `bun run test`
Expected: All tests pass (the 6 original failures should now be fixed).

- [ ] **Step 3: Verify no new warnings**

Run: `bun run lint 2>&1 | grep -i "warn"`
Expected: No new warnings.

- [ ] **Step 4: Count final line metrics**

Run line count comparison before/after to confirm reduction.

- [ ] **Step 5: Final commit with summary**

```bash
git commit -m "chore: codebase slimming complete — fix 6 test failures, delete dead code, wire plugin system"
```
