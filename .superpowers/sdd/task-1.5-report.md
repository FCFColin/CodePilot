# Task 1.5 Report: Remove unused dependencies from @codepilot/core

**Status:** ✅ Done

**Commit:** `740f11c` — remove 4 unused deps from @codepilot/core

**Removed dependencies:**
- `@effect/platform` — zero imports in `packages/core/src/`
- `@effect/platform-node` — zero imports in `packages/core/src/`
- `@effect/schema` — only referenced in comments, no actual imports
- `@modelcontextprotocol/sdk` — zero imports in `packages/core/src/` (used only in `@codepilot/mcp`)

**Verification:**
- `bun install` — lockfile updated, 955 packages checked (no changes)
- `bun run lint` — all 10 packages pass (exit 0)
- `bun run test` — 4629 pass, 26 skip, 0 fail
