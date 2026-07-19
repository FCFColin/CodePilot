# Task 3.3 Report: Unify Desktop ToolCallInfo to use shared type

## Changes Made

**File: `packages/desktop/src/renderer/context/Agent.tsx`**

1. **Deleted local `ToolCallInfo` interface** (was lines 50-56, 5 fields: `id`, `name`, `args`, `status`, `output`)
2. **Added `import type { ToolCallInfo }` from `@codepilot/shared`** (7-field superset: adds `durationMs?`, `error?`)
3. **Updated comment** from "Message / ToolCallInfo / AgentContextValue 在 app 包本地定义 (后续 P1-7 可与 @codepilot/shared 的 ChatMessage 桥接)" to reflect that ToolCallInfo is now from shared

## Not Changed: `Message` interface

The local `Message` interface was **not** removed because it does not directly duplicate `ChatMessage` from shared:
- `Message.text` vs `ChatMessage.content` — different field names
- `Message` lacks `timestamp` (required in `ChatMessage`)
- `Message` lacks `thinking?` field
- `session.tsx` has a `toChatMessage()` bridge function that handles the mapping

## Verification

- `cd packages\desktop && bun test`: **526 pass, 21 skip, 0 fail** ✅
- `bun run lint` (desktop): **0 errors** ✅
- TUI lint errors (`Cannot find name 'ChatMessage'`) are pre-existing and unrelated
