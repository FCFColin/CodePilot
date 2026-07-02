# Task 0.2 Report: 提取 providers 子包协议

**Status:** Complete

## Commits
- `2113239` - refactor(providers): extract ProviderProtocol to shared protocols package

## Changes
1. **Created** `src/codepilot/providers/_protocols.py` — re-exports from `codepilot.protocols._core` and `codepilot.protocols._provider`
2. **Modified** `src/codepilot/providers/base.py`:
   - Replaced local dataclass definitions (TextDelta, ThinkingDelta, ToolCall, Usage, Done, AgentEvent, Message, ToolCallResult) with imports from `codepilot.protocols._core`
   - Added import of `ProviderProtocol` from `codepilot.protocols._provider`
   - Changed `class BaseProvider(ABC)` to `class BaseProvider(ProviderProtocol)`
   - Removed `from abc import ABC, abstractmethod`
   - Updated return types from concrete TypedDict unions to `Any` to match `ProviderProtocol`
   - Changed `@abstractmethod` stubs (`...`) to `raise NotImplementedError`

## Test Summary
- `tests/unit/test_agent_events.py` — 12 passed
- `tests/unit/test_app_provider.py` — passed
- `tests/unit/test_agent_events_extended.py` — passed
- All 37 tests across provider-related test files passed

## Concerns
- Importing `codepilot` is slow (~20s), causing pytest to need 5-minute timeout. No regression from this change.

## Report Path
`D:\Project\编码智能体CLI\.superpowers\sdd\task-0.2-report.md`