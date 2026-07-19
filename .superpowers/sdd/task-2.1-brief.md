### Task 2.1: Delete 6 unused context providers (~700 lines)

**Files to delete:**
- `packages/core/src/context/providers/impl/web.ts` (~120 lines)
- `packages/core/src/context/providers/impl/directory.ts` (~100 lines)
- `packages/core/src/context/providers/impl/file.ts` (~100 lines)
- `packages/core/src/context/providers/impl/diff.ts` (~90 lines)
- `packages/core/src/context/providers/impl/git.ts` (~90 lines)
- `packages/core/src/context/providers/impl/search.ts` (~100 lines)

**Files to modify:**
- `packages/core/src/context/providers/impl/index.ts` — remove re-exports for deleted files
- `packages/core/src/context/providers/index.ts` — check/update barrel
- `packages/core/src/context/index.ts` — check/update barrel

**Evidence:** All 6 `makeXxxProvider` functions are defined but NEVER called from production code. Only referenced in:
- Their own definition/export files
- Test files (`providers.test.ts`, `web-security.test.ts`)
- Barrel re-exports

The tests should also be deleted or updated:
- `packages/core/src/context/providers/__tests__/providers.test.ts` — delete or strip provider-specific tests
- `packages/core/src/context/providers/__tests__/web-security.test.ts` — delete (tests web provider SSRF)

**Verification:**
- `bun run lint` — zero errors
- `cd packages/core && bun test src/context/` — remaining tests pass
- `bun run test` — no regressions
