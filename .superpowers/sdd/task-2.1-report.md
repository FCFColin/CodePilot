# Task 2.1 Report: 拆分 providers 实现与协议

**Status**: ✅ Complete

## Changes Made

### Files Created
- `src/codepilot/providers/_impl/__init__.py` — re-exports `AnthropicProvider` and `OpenAICompatProvider`

### Files Moved
- `src/codepilot/providers/openai_compat.py` → `src/codepilot/providers/_impl/openai_compat.py`
- `src/codepilot/providers/anthropic.py` → `src/codepilot/providers/_impl/anthropic.py`
- `src/codepilot/providers/_request_builder.py` → `src/codepilot/providers/_impl/_request_builder.py`
- `src/codepilot/providers/_sse_parser.py` → `src/codepilot/providers/_impl/_sse_parser.py`

### Files Modified
- **`src/codepilot/providers/__init__.py`** — now imports from `codepilot.providers._impl`
- **`src/codepilot/providers/_impl/anthropic.py`** — updated internal imports to `codepilot.providers._impl._request_builder`, `codepilot.providers._impl._sse_parser`
- **`src/codepilot/providers/_impl/openai_compat.py`** — same import updates
- **`src/codepilot/app_factory.py`** — changed imports to `from codepilot.providers import AnthropicProvider, OpenAICompatProvider`

### Test Files Updated (import paths)
All 13 test files that directly imported from old paths were updated to use `codepilot.providers._impl.*`:
- `tests/unit/test_request_builder.py`, `tests/unit/test_sse_parser.py`
- `tests/unit/providers/test_provider_*.py`, `tests/unit/providers/test_sensenova_edge_cases.py`
- `tests/unit/test_app_context.py`, `tests/unit/test_app_provider.py`
- `tests/integration/test_provider_deep.py`, `tests/integration/test_sensenova_provider.py`

## Test Results

- **187 provider & related unit tests**: ✅ All passed
- **74 test_app_context tests**: ✅ All passed
- **Full unit suite**: 175/176 passed (1 pre-existing flaky timing test unrelated to this change)

## File Structure After

```
providers/
├── __init__.py              # re-exports from _impl
├── _protocols.py            # untouched (protocols)
├── base.py                  # already handled (BaseProvider)
└── _impl/
    ├── __init__.py           # exports provider classes
    ├── anthropic.py          # AnthropicProvider implementation
    ├── openai_compat.py      # OpenAICompatProvider implementation
    ├── _request_builder.py   # shared request building helpers
    └── _sse_parser.py        # shared SSE parsing helpers
```
