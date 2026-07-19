### Task 0.2: Fix broken `adaptLLMProvider` imports in 4 test files

**Files:**
- Modify: `packages/core/e2e-test/cli-flow.test.ts`
- Modify: `packages/cli/src/__tests__/llm-adapter.test.ts`
- Modify: `packages/desktop/src/__tests__/sidecar-e2e.test.ts`
- Modify: `packages/desktop/src/__tests__/sidecar-rpc.test.ts`

**Context:** `adaptLLMProvider`/`adaptLLMProviderToRunner` was removed from `core/src/index.ts` exports during `codebase-deep-slim-v2`, but 4 test files still reference it. You need to check each file and fix the import.

**Key insight:** Different files may have different import patterns:
1. Some import `adaptLLMProviderToRunner` directly (which may not be exported from core)
2. Some import `agent` or `provider` namespaces that may have internal references

**Goal:** All 4 files must import correctly from `@codepilot/core` (or adjacent paths). The V2 equivalent is `adaptLLMProviderToRunner` — if any file imports the old `adaptLLMProvider`, update to the V2 name.

- [ ] **Step 1: Check each file's import**

Search for all imports in the 4 files referencing `adaptLLMProvider` or `adaptLLMProviderToRunner`.

- [ ] **Step 2: Check core/src/index.ts exports**

Check whether `adaptLLMProviderToRunner` is exported from `@codepilot/core`. If not, either:
- Re-export it from `core/src/index.ts` (preferred if the function still exists in the package)
- Or add the re-export from `./agent/llm-adapter` (where `adaptLLMProviderToRunner` / `makeRunnerProvider` lives)

- [ ] **Step 3: Apply the fix per file**

For each of the 4 test files:
- If it imports `adaptLLMProvider` (V1 name) → update to `adaptLLMProviderToRunner` (V2 name)
- If it imports `adaptLLMProviderToRunner` but it's not exported → re-export it from `core/src/index.ts`
- If it imports `agent` or `provider` and the error is indirect → trace the chain and fix

- [ ] **Step 4: Run tests for each file**

For each file:
- `cd packages/core && bun test e2e-test/cli-flow.test.ts`
- `cd packages/cli && bun test src/__tests__/llm-adapter.test.ts`
- `cd packages/desktop && bun test src/__tests__/sidecar-e2e.test.ts`
- `cd packages/desktop && bun test src/__tests__/sidecar-rpc.test.ts`

- [ ] **Step 5: Run full lint**

Run: `bun run lint` — zero errors.

- [ ] **Step 6: Commit**
