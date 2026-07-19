### Task 1.6: Delete TeammateService (~300 lines of dead code)

**Files:**
- Modify: `packages/core/src/subagent/teammate.ts` (delete TeammateService section)
- Modify: `packages/core/src/runtime.ts` (remove TeammateService Layer registration)
- Modify or delete: `packages/core/src/subagent/__tests__/cache-share.test.ts` (if it only tests TeammateService)
- Possibly: `packages/core/src/subagent/index.ts` (check if TeammateService is explicitly re-exported)

**Context:** TeammateService has zero production consumers (confirmed by P5-8 review — only Layer registration and test files reference it). The file contains 4 services: TeammateService, ActiveTrackerService, SubagentRegistryService, TaskStopRegistryService. Only TeammateService is dead; the other 3 are used by coordinator.ts.

**Steps:**

- [ ] **Step 1: Read teammate.ts to identify TeammateService boundaries**

Read `packages/core/src/subagent/teammate.ts`. Find the TeammateService-related type definitions, the Context.Tag, the service interface, and the Live implementation. The file starts with a long comment about TeammateService (lines 1-30).

- [ ] **Step 2: Check what else imports TeammateService**

Run `rg "TeammateService" packages/ --include='*.ts'` to see all references.

- [ ] **Step 3: Delete TeammateService code**

In `teammate.ts`, remove:
- TeammateService class (Context.Tag)
- TeammateService interface
- TeammateServiceLive (Layer) — but check if it's referenced under a different name
- TeammateConfig type
- The big comment block at the top about TeammateService (lines 1-18)

Keep: ActiveTrackerService, SubagentRegistryService, TaskStopRegistryService and their implementations.

- [ ] **Step 4: Remove TeammateService from runtime.ts**

In `packages/core/src/runtime.ts`:
- Remove `import { TeammateServiceLive } from "./subagent/teammate"` (line ~30)
- Remove `const teammateLayer = TeammateServiceLive as AnyLayer` (line ~201)
- Remove `teammateLayer` from the `allLayers` array (line ~286)

- [ ] **Step 5: Handle test files**

- `packages/core/src/subagent/__tests__/cache-share.test.ts` imports TeammateService — if all tests in this file depend on TeammateService, delete the file. If some tests use other services, update the imports.

- [ ] **Step 6: Run lint**

Run: `bun run lint` — zero errors.

- [ ] **Step 7: Run subagent tests**

Run: `cd packages/core && bun test src/subagent/`
Expected: All tests pass.

- [ ] **Step 8: Commit**
