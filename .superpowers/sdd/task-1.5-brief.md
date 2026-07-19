### Task 1.5: Remove unused dependencies from @codepilot/core

**Files:**
- Modify: `packages/core/package.json` (remove 4 unused deps)

**Context:** 4 dependencies in `@codepilot/core/package.json` have zero static import statements in `packages/core/src/`:

1. `@effect/schema` (line 29) — Schema imported from `effect`, not `@effect/schema`
2. `@effect/platform` (line 27) — zero imports
3. `@effect/platform-node` (line 28) — zero imports
4. `@modelcontextprotocol/sdk` (line 31) — used only in @codepilot/mcp

- [ ] **Step 1: Search for actual imports**

Run grep for each package name in `packages/core/src/`:
```
rg "@effect/schema" packages/core/src/ --include='*.ts'
rg "@effect/platform[^-]" packages/core/src/ --include='*.ts'
rg "@effect/platform-node" packages/core/src/ --include='*.ts'
rg "@modelcontextprotocol/sdk" packages/core/src/ --include='*.ts'
```

- [ ] **Step 2: Remove the 4 lines from packages/core/package.json**

Delete these lines from `dependencies`:
```
"@effect/platform": "^0.96.2",
"@effect/platform-node": "^0.107.0",
"@effect/schema": "^0.75.5",
"@modelcontextprotocol/sdk": "^1.29.0",
```

- [ ] **Step 3: Update lockfile**

Run: `bun install`

- [ ] **Step 4: Run lint and tests**

Run: `bun run lint` then `bun run test`
Expected: Zero errors. If any runtime error occurs about missing modules, revert and note which dep couldn't be removed.

- [ ] **Step 5: Commit**
