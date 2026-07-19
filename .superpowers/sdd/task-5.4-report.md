# Task 5.4: Complete /plugin install CLI command

## Status: ✅ Complete

## Changes

### 1. `packages/core/src/index.ts`
- Added `PluginManifestSchema` to the curated plugin exports block (was missing despite being defined and re-exported from `./plugin`)

### 2. `packages/cli/src/commands/mcp.ts`
- Added imports: `Schema` from `effect`, `PluginService` and `PluginManifestSchema` from `@codepilot/core`, `join` from `node:path`, `readFile` from `node:fs/promises`
- Replaced the sync stub handler (lines 376-388) with a proper async implementation that:
  1. Reads `plugin.json` (or `manifest.json` as fallback) from the given path
  2. Parses JSON
  3. Validates via `Schema.decodeUnknown(PluginManifestSchema)`
  4. Installs via `PluginService.load()` if available, falling back to `PluginRegistryService.register()`
  5. Reports success/failure to user

### 3. `packages/cli/src/commands/__tests__/index.test.ts`
- Added `await` to the `/plugin install` test (handler is now async)

## Test Results
- **bun run lint**: ✅ All 11 packages pass (0 errors)
- **bun run test**: ✅ 4597 pass, 26 skip (baseline), 0 fail, 11915 expect() calls
