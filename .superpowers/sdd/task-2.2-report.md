# Task 2.2 Report: 拆分 tools 实现与协议

## Status: ✅ Complete

## Summary
Moved all individual tool implementation files from `src/codepilot/tools/` into `src/codepilot/tools/_impl/` subdirectory, keeping `registry.py` and `__init__.py` at the parent level.

## Changes Made

### Source Code
- Created `src/codepilot/tools/_impl/` directory
- Created `src/codepilot/tools/_impl/__init__.py` re-exporting all 9 tool classes
- Moved 9 tool files + `_formatting.py` into `_impl/`:
  - `file_read.py`, `file_write.py`, `file_edit.py`, `list_files.py`
  - `shell_exec.py`, `search_code.py`, `web_fetch.py`, `diagnose.py`, `plan_tool.py`
  - `_formatting.py`
- Updated `tools/registry.py`:
  - Changed `_formatting` import to `codepilot.tools._impl._formatting`
  - Updated lazy imports in `create_default_registry` to use `codepilot.tools._impl`
- Updated `tools/__init__.py` to import from `codepilot.tools._impl`

### Dependent Files
- Updated `src/codepilot/app_commands.py` import path
- Updated `src/codepilot/commands/plan.py` import path
- Updated all 31 test files with import path changes (both import statements and `@patch` targets)

### Verification
- `python -c "from codepilot.tools.registry import ToolRegistry; from codepilot.tools._impl import ReadFileTool; print('OK')"` ✅
- `pytest tests/unit/tools/ -q`: 93 passed, 1 deselected (1 pre-existing Windows locale issue in `test_command_start_oserror_extended`)

### Commit
`38b2eab` - `refactor(tools): split registry from tool implementations in _impl/`
