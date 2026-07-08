# Codebase Simplification V2 — Design

**Date**: 2026-07-09
**Phase**: Post Python→TS migration cleanup (follow-up to `b286a1a`, `58af573`, `627e061`)
**Audit**: ARCH-004 / DP-09

## Scope

Remove dead packages/modules, merge related modules, inline trivial re-export files, add ADR deprecation banners, extract repeated code patterns.

## Design

### S1. Package cleanup

Delete 4 empty stub packages (`schema`, `sdk`, `plugin`, `server`) — each contains only `export {}`. Remove their `workspace:*` deps from `packages/codepilot/package.json`. Update `turbo.json` pipeline if needed.

- **Files to delete**: `packages/schema/`, `packages/sdk/`, `packages/plugin/`, `packages/server/`
- **Files to edit**: `packages/codepilot/package.json`

### S2. Dead code deletion

- `packages/core/src/resilience/` — duplicate, never imported (superseded by `packages/llm/` version)
- `packages/core/src/instruction/` — dead, no index.ts, zero consumers
- `evals/` — references dead Python path
- `.trae/specs/` — old Trae IDE spec files (not production code)
- `packages/desktop/test-*.{js,mjs,cjs}` — 15 test stub files, integration tests migrated

### S3. Module merging

- `cost/` (4 files) → `telemetry/` — both independent, only consumed via barrel. Move files, update `telemetry/index.ts`, update `schema/index.ts` + core `index.ts` barrel
- `legacy-db/` (6 files) → `migration/` — migration already depends on legacy-db types. Move files, update migration imports, update core `index.ts` barrel

### S4. Layer inlining

3 trivial re-export files (3 lines each): `memory/layer.ts`, `repomap/layer.ts`, `scheduler/layer.ts`. Each is `export { X } from "./service"`. Delete them, point parent `index.ts` directly at `./service`.

### S5. ADR deprecation banners

Add banner to `docs/adr/001.md` through `013.md` — these are Python-era ADRs for reference only.

### S6. Code pattern extraction

Extract `decodeInput()` utility to `tool/utils.ts` — consolidates the repeated `Schema.decodeUnknownSync` + `Effect.try` pattern across 12 tool files.
