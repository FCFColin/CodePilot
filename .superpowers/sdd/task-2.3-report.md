# Task 2.3 Report: Delete unused hook types

## Status: ✅ Complete

## Deletions

### `packages/core/src/hook/types.ts`

| Item | Lines removed | Reason |
|------|--------------|--------|
| `HookKind` type (`"transform" \| "shell" \| "prompt" \| "agent"`) | ~18 | Never imported anywhere; only referenced in its own definition + comments |
| `HookSemantics` interface (`{ once?: boolean; async?: boolean }`) | ~27 | Never imported anywhere; defined but zero consumers |
| `HookDef.kind` field (and its JSDoc) | ~2 | Field stored but never *read* by registry/service implementation |
| Associated comments (header, JSDoc `kind` references, `kind="shell"` wording) | ~8 | Cleanup to remove stale descriptions |

### `packages/core/src/hook/factories.ts`

| Item | Lines removed | Reason |
|------|--------------|--------|
| `kind: "shell"` in `shellHook()` | 1 | Would be unknown property without `HookDef.kind` |
| `kind: "prompt"` in `promptHook()` | 1 | Same |
| `kind: "agent"` in `agentHook()` | 1 | Same |
| JSDoc lines mentioning `- kind = "..."` | 2 | Cleanup |

### Kept (confirmed in-use)

- **`ShellType`** — used by `shell-exec.ts` (buildShellArgs, shellExec, runShellHook) and `factories.ts`
- **`HookCondition`** — used by `registry.ts` (matchesCondition, line 133)
- **`HookDef.when`** — read in `registry.ts` line 133
- **`HookDef.once`** — read in `registry.ts` line 254
- **`HookDef.async`** — read in `registry.ts` lines 322, 393, 416
- **`HookDef.command`** — set in `factories.ts` line 104
- **`HookDef.shell`** — set in `factories.ts` line 105

## Verification

- `bun run lint` (tsc --noEmit): **0 errors**
- `cd packages/core && bun test src/hook/`: **69/69 pass**
