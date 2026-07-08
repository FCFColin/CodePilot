# Codebase Simplification Design

> 全面清理、删除、整理、简化、优化本代码库，避免新增问题和改变功能。

**Date**: 2026-07-08
**Status**: Approved for implementation
**Audit**: DP-09 / ARCH-004

---

## Scope

Full-spectrum simplification of `D:\Project\编码智能体CLI` — a TypeScript monorepo (9 packages, ~315 source files) that migrated from Python to TypeScript.

**Constraint**: Zero behavior change. All existing tests must pass without modification.

---

## Section 1: Git Housekeeping

Commit the ~300 staged deletions and currently modified files as a single cleanup commit.

**Files affected**:
- Staged deletions: `legacy/python/`, `tests/`, `test_complex/`, `docs/archive/`, `packages/desktop/test-*`, `.trae/`, `pyproject.toml`, `uv.lock` (~200 files)
- Modified: `sidecar-entry.ts`, `parser.ts`, `.gitignore`, `package.json`, `bun.lock`

**Commit message**: `chore: finalize Python→TS migration cleanup — remove legacy Python, Go tests, archive docs`

**Verification**: `git status` shows clean working tree.

---

## Section 2: Doc Archival & Consolidation

Reduce docs/ from 44 files / 6,373 lines by ~37%.

### 2.1 Archive inactive docs
- `docs/migration/risk-register.md` → `docs/archive/risk-register.md` (1,100 lines)
- `docs/self-inspection/v1/self-inspection-v1-evidence.md` → `docs/archive/self-inspection-v1-evidence.md` (770 lines)

### 2.2 Merge budget docs
- `docs/capacity-budget.md` + `docs/performance-budget.md` → `docs/budgets.md` (138→51 lines)

### 2.3 Mark superseded ADRs
- ADR-005 (OpenTelemetry): Add `[Superseded by ADR-014]` banner
- ADR-011 (Prometheus): Add `[Superseded by ADR-014]` banner
- ADR-021 (TUI Evolution): Add `[Superseded by ADR-023]` banner
- ADR-024 (Server Architecture): Add `[Deferred]` banner

### 2.4 Mark Python-era ADRs as historical
- ADR-001 to ADR-014: Add `[Python-era — intent preserved, TS equivalents adopted]` banner

---

## Section 3: Dead Code & Stubs

### 3.1 legacy-ui/ restructure
Rename `packages/tui/src/legacy-ui/` → `packages/tui/src/ui-data/` (the name "legacy" is misleading — it's the active data/types layer).

Delete 5 unused files (no internal or external consumers):
- `banner.ts` (169 lines)
- `panels.ts` (320 lines)
- `live-panel.ts` (218 lines)
- `slash.ts` (408 lines)
- `display.ts` (293 lines)

Keep actively-used files:
- `types.ts` (404 lines) — imported by `components/DiffViewer.tsx`
- `diff-view.ts` (192 lines) — imported by `components/DiffViewer.tsx`
- `__tests__/legacy-ui.test.ts` — tests for the kept files

Update imports in:
- `components/DiffViewer.tsx`: `legacy-ui/diff-view` → `ui-data/diff-view`
- `components/__tests__/DiffViewer.test.ts`: same
- `src/index.ts`: `legacy-ui` → `ui-data`

### 3.2 Sidecar stubs
Keep as-is (user preference: stubs are temporarily needed).

---

## Section 4: File Merges

### 4.1 Provider factories (7 files → 1)
Merge 7 nearly-identical factory files into `providers/provider-factories.ts`:
- `groq.ts` (23 lines), `deepseek.ts` (23), `openrouter.ts` (23), `mistral.ts` (23), `together.ts` (23), `lmstudio.ts` (24), `anthropic.ts` (23)

New structure:
```ts
const PROVIDER_CONFIGS = {
  groq:    { id: "groq", envKey: "GROQ_API_KEY",    baseUrl: "https://api.groq.com/openai/v1" },
  deepseek:{ id: "deepseek", envKey: "DEEPSEEK_API_KEY", baseUrl: "https://api.deepseek.com/v1" },
  openrouter:{ id: "openrouter", envKey: "OPENROUTER_API_KEY", baseUrl: "..." },
  mistral: { id: "mistral", envKey: "MISTRAL_API_KEY", baseUrl: "..." },
  together:{ id: "together", envKey: "TOGETHER_API_KEY", baseUrl: "..." },
  lmstudio:{ id: "lmstudio", envKey: "LMSTUDIO_API_KEY", baseUrl: "..." },
  // anthropic excluded — uses makeAnthropicProvider (non-OpenAI-compatible factory)
} as const
```

Update `providers/index.ts` barrel to export from single file.

### 4.2 Merge security/redact.ts into security/filter.ts
`redact.ts` (20 lines, 2 pure functions) is already re-exported by `filter.ts`. Inline the functions and delete `redact.ts`.

### 4.3 Merge config/types.ts into config/schema.ts
`types.ts` (43 lines, 4 interfaces) provides types that belong in `schema.ts` alongside the Config class.

### 4.4 Merge db/sql.ts into db/index.ts
`sql.ts` (14 lines, 2 exports) — trivial enough to inline in the barrel file.

### 4.5 Flatten protocol/ module
`protocol/index.ts` only does `export * from "./types"`. Rename `types.ts` → `protocol.ts`, delete barrel.

### 4.6 Merge hook/builtin/index.ts into hook/index.ts
`hook/builtin/index.ts` (5 lines, 2 exports) — `hook/index.ts` already does `export * from "./builtin"`. Inline.

### 4.7 Merge tool/utils/path.ts into security/paths.ts
`path.ts` (13 lines, 1 function) — the function is path-related and belongs alongside existing path utilities.

---

## Section 5: Layer Splits

Three modules have `layer.ts` files that contain both service implementation and Layer assembly. Extract implementation logic into `service.ts`.

### 5.1 scheduler/layer.ts (708 lines) → service.ts
Current: `scheduler/layer.ts` contains service interface + implementation + Layer. `scheduler/service.ts` is 118 lines.
Fix: Move implementation from `layer.ts` to `service.ts`. `layer.ts` retains only `Layer.effect(...)` assembly.

### 5.2 repomap/layer.ts (573 lines) → service.ts
Same pattern: `service.ts` is 90 lines, `layer.ts` is 573 lines.

### 5.3 memory/layer.ts (507 lines) → service.ts
Same pattern: `service.ts` is 158 lines, `layer.ts` is 507 lines.

### 5.4 TUI keymap.ts (727 lines) → split by category
**Investigate first**: read keymap.ts to understand its internal structure, then determine optimal split boundaries.
Likely split: `keymap/core.ts` (movement/search), `keymap/edit.ts` (text operations), `keymap/index.ts` (re-exports + key bindings).

---

## Section 6: Code Pattern Simplification

### 6.1 Remove redundant async wrappers
Pattern: `async function foo(): Promise<T> { return await bar() }` → `function foo(): Promise<T> { return bar() }`
Files: ~15 files across core package.

### 6.2 Remove redundant type assertions
Remove `as Type` where TypeScript already infers the type.
Files: ~10 files.

### 6.3 Simplify nested ternaries
Replace deep ternary chains with lookup tables or if/else chains.
Primary target: `keymap.ts` (727 lines).

### 6.4 Remove dead barrel exports
Remove exports that reference non-existent symbols.
Files: ~5 barrel files.

### 6.5 Consolidate duplicate guard clauses
Extract repeated patterns (e.g., `catchAllCause` + `logError` wrappers).
Files: `context/service.ts`, `security/evaluator.ts`.

### 6.6 Remove unused imports
Clean up unused imports across ~30 files.

---

## Implementation Order

1. **Git housekeeping** — single commit for staged deletions
2. **Doc archival** — archive, merge, add banners (multiple files, no code risk)
3. **File merges** — from simplest (redact→filter) to most complex (provider factories)
4. **Layer splits** — one module at a time, test after each
5. **Code patterns** — from safest (unused imports) to riskiest (ternary simplification)
6. **legacy-ui restructure** — depends on component import updates

## Verification

After each Section:
- `tsc --noEmit` (type check)
- `bun run build` in affected packages
- `bun test` in affected packages
