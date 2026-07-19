### Task 1.1: Delete orphan `core/src/utils/question.ts` and fix test import

**Files:**
- Delete: `packages/core/src/utils/question.ts`
- Modify: `packages/core/src/utils/__tests__/question.test.ts` (line 19: import path)

**Context:** `question.ts` is a 3-line re-export shim from `@codepilot/tool`. It re-exports all question symbols. `QuestionLive` is already directly exported from `core/src/index.ts`. The orphan file should be deleted, and the test file that imports from it needs to be updated.

- [ ] **Step 1: Delete the orphan**

Delete `packages/core/src/utils/question.ts`.

- [ ] **Step 2: Update test import**

In `packages/core/src/utils/__tests__/question.test.ts`, change line 19:
```typescript
// Before
} from "../question"

// After
} from "@codepilot/tool"
```

- [ ] **Step 3: Run tests**

Run: `cd packages/core && bun test src/utils/__tests__/question.test.ts`
Expected: All tests pass (import now resolves through `@codepilot/tool`).

- [ ] **Step 4: Run lint**

Run: `bun run lint` — zero errors.

- [ ] **Step 5: Commit**
