# Task 1.2 Report: Delete duplicate schemas from `tool/src/schema.ts`

## Status: Complete

## Commits
- `bce47c0` — Task 1.2: Remove duplicate schemas from tool/src/schema.ts

## Steps Performed
1. ✅ Verified no consumers import these from `@codepilot/tool` — all consumers use `core/src/schema/tool-inputs.ts`
2. ✅ Deleted 4 Schema.Struct definitions: `NotebookEditInput`, `PowerShellInput`, `EnterPlanModeInput`, `ExitPlanModeInput`
3. ✅ Deleted 4 corresponding type aliases: `NotebookEditInputType`, `PowerShellInputType`, `EnterPlanModeInputType`, `ExitPlanModeInputType`
4. ✅ Lint: `bun run lint` — 0 errors (all 11 packages pass)
5. ✅ Tests: `cd packages/tool && bun test` — 68 pass, 0 fail
6. ✅ Committed

## Verification
- `git show HEAD:packages/tool/src/schema.ts | grep NotebookEditInput|PowerShellInput|EnterPlanModeInput|ExitPlanModeInput` — no output (all removed)
- Canonical definitions remain in `core/src/schema/tool-inputs.ts`
