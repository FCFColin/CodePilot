### Task 0.1: Fix Windows `/tmp/` path in hook lint tests

**Files:**
- Modify: `packages/core/src/hook/__tests__/hook.test.ts`

**Context:** The lint hook tests write temp files to `/tmp/` which doesn't exist on Windows. Need to use `os.tmpdir()` instead.

- [ ] **Step 1: Find the `/tmp/` usages in hook.test.ts**
- [ ] **Step 2: Add imports and replace `/tmp/` paths**
- [ ] **Step 3: Run the hook tests to verify**
- [ ] **Step 4: Commit**

**Expected changes:**
- Add `import { tmpdir } from "node:os"` and `import { join } from "node:path"` to the test file
- Replace every occurrence of `'/tmp/` with `join(tmpdir(), `

**Verification:**
- `cd packages/core && bun test src/hook/__tests__/hook.test.ts` — all tests should pass
- `bun run lint` — zero errors
