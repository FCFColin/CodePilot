# Task 3.2: Unify TUI ChatMessage to use shared type

## Status: Done

## Changes Made

**File: `packages/tui/src/components/MessageList.tsx`**

1. Removed local `ChatMessage` interface (was 6 fields: `id`, `role`, `content`, `thinking`, `toolCalls`, `timestamp`)
2. Added `import type { ChatMessage, MessageRole } from "@codepilot/shared"` 
3. Changed re-export from `export type { MessageRole } from "@codepilot/shared"` to `export type { ChatMessage, MessageRole }`

## Compatibility Analysis

| Field | TUI Local | Shared | Compatible? |
|-------|-----------|--------|-------------|
| `id` | `string` | `MessageId` (= `string`) | Yes |
| `role` | `MessageRole` | `MessageRole` | Yes (same source) |
| `content` | `string` | `string` | Yes |
| `thinking` | `string?` | `string?` | Yes |
| `toolCalls` | `{name, args}[]` | `ToolCallInfo[]` (has extra fields) | Yes — TUI never reads/populates `toolCalls`, structural typing allows superset |
| `timestamp` | `number` | `number` | Yes |
| `isStreaming` | — | `boolean?` | Ignored (optional) |
| `usage` | — | `TokenUsage?` | Ignored (optional) |
| `error` | — | `string?` | Ignored (optional) |

**Key decision:** `toolCalls` type differs (TUI had `args: unknown`, shared has `args: Record<string, unknown>` plus extra `id`/`status`/`output` fields). Since TUI never constructs or reads `toolCalls` in rendering, the shared `ToolCallInfo` superset is structurally compatible — no `Omit<>` override needed.

## Verification

- `cd packages/tui && bun test` — **676 pass, 0 fail**
- `bun run lint` — **0 errors**

## No changes needed in `packages/tui/src/components/index.ts`

The existing `type ChatMessage` re-export on line 13 continues to work because MessageList still exports `ChatMessage` (now re-exported from shared).
