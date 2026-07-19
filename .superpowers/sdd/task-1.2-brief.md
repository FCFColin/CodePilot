### Task 1.2: Delete duplicate schemas from `tool/src/schema.ts`

**Files:**
- Modify: `packages/tool/src/schema.ts` (delete 4 duplicate Schema definitions + type aliases)

**Context:** 4 Schema definitions in `tool/src/schema.ts` are duplicated in `core/src/schema/tool-inputs.ts` and NOT consumed from the `tool` version by any production code. `@codepilot/tool` re-exports everything from `schema.ts` via `export *` (line 5 of `packages/tool/src/index.ts`), so after deleting these, they'll naturally stop being part of the public API.

**The 4 duplicate schemas to remove from `packages/tool/src/schema.ts`:**

1. `NotebookEditInput` (lines ~283-296) + `NotebookEditInputType` (line ~475)
2. `PowerShellInput` (lines ~298-310) + `PowerShellInputType` (line ~476)
3. `EnterPlanModeInput` (lines ~312-317) + `EnterPlanModeInputType` (line ~477)
4. `ExitPlanModeInput` (lines ~319-324) + `ExitPlanModeInputType` (line ~478)

Their canonical definitions are in `core/src/schema/tool-inputs.ts`.

- [ ] **Step 1: Verify no consumers import these from @codepilot/tool**

Search for these type names across the codebase (excluding the source files).
Expected: Only `core/src/schema/tool-inputs.ts` imports/uses them.

- [ ] **Step 2: Delete the duplicate schemas from tool/src/schema.ts**

Remove the 4 Schema.Struct definitions and their 4 corresponding type alias lines.

- [ ] **Step 3: Run lint**

Run: `bun run lint` — zero errors.

- [ ] **Step 4: Run tests**

Run: `cd packages/tool && bun test`
Expected: All tests pass.

- [ ] **Step 5: Commit**
