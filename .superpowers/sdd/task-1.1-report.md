# Task 1.1 Report: Delete orphan `question.ts` and fix test import

## Status: ✅ Complete

## Changes
1. **Deleted** `packages/core/src/utils/question.ts` — 3-line re-export shim from `@codepilot/tool`
2. **Modified** `packages/core/src/utils/__tests__/question.test.ts:19` — import path changed from `"../question"` to `"@codepilot/tool"`

## Verification
- **Tests**: 32/32 pass (bun test)
- **Lint**: Zero errors across all 11 packages (bun run lint --filter "*")

## Commit
`9599c12` — `chore: delete orphan question.ts re-export shim, update test import to @codepilot/tool`
