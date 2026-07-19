### Task 3.2: Unify TUI ChatMessage to use shared type

**Files:**
- Modify: `packages/tui/src/components/MessageList.tsx` (delete local ChatMessage, import from shared)

**Changes:**
In `packages/tui/src/components/MessageList.tsx`:
1. Delete the local `ChatMessage` interface (lines ~24-31) which has 6 fields
2. Import `ChatMessage` from `@codepilot/shared` instead — this has 8 fields (superset)
3. If TUI's `toolCalls` field has a different shape (`{ name: string; args: unknown }[]` vs `ToolCallInfo[]`), decide: either use `Omit<ChatMessage, 'toolCalls'> & { toolCalls: ... }` or switch to shared ToolCallInfo

**Simplest approach:** TUI uses `ChatMessage` primarily for rendering text/thinking. It doesn't need the extra fields (isStreaming, usage, error) — just ignore them (TypeScript structural typing allows this if the interface is compatible).

If `toolCalls` type is incompatible, create a local extension type and explain why.

**Verification:**
- `cd packages/tui && bun test` — all pass
- `bun run lint` — zero errors
