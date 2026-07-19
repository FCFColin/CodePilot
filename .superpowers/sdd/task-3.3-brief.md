### Task 3.3: Unify Desktop ToolCallInfo to use shared type

**Files:**
- Modify: `packages/desktop/src/renderer/context/Agent.tsx` (delete local ToolCallInfo, import from shared)

**Changes:**
In `packages/desktop/src/renderer/context/Agent.tsx`:
1. Delete the local `ToolCallInfo` interface (lines ~50-56) which has 5 fields
2. Delete the local `Message` interface if it duplicates `ChatMessage` from shared
3. Import `ToolCallInfo` from `@codepilot/shared` — this has 7 fields (superset with durationMs, error)
4. Desktop doesn't use durationMs or error — just don't populate them

**Simplest approach:** Replace the local type with the import. The extra fields are all optional or can be left undefined.

**Verification:**
- `cd packages/desktop && bun test` — all pass
- `bun run lint` — zero errors
