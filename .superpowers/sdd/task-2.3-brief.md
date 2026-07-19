### Task 2.3: Delete unused hook types (~60-80 lines)

**File:** `packages/core/src/hook/types.ts`

**Evidence:** The following types and fields are defined but NEVER used by HookService implementation:
- `HookKind` (type and its values `"transform" | "shell" | "prompt" | "agent"`)
- `ShellType` (type alias `"bash" | "powershell"`)
- `HookCondition` (entire interface with `match`, `pattern` fields)
- `HookSemantics` (entire interface with `once`, `async` fields)
- `HookDef.kind` field
- `HookDef.when` field (of type `HookCondition`)
- `HookDef.once` field (of type `boolean`)
- `HookDef.async` field (of type `boolean`)
- `HookDef.command` field
- `HookDef.shell` field (of type `ShellType`)

**Approach:** 
1. Read `packages/core/src/hook/types.ts` fully
2. For each candidate type/field, search for all references across the codebase
3. If confirmed unused, delete them
4. Check `packages/core/src/hook/index.ts` for re-exports of deleted types

**Verification:**
- `bun run lint` — zero errors
- `cd packages/core && bun test src/hook/` — all tests pass
