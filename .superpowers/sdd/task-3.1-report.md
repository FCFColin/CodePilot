## Task 3.1: 建立插件注册机制 – Report

**State:** ✅ Done

### What was done
- Created `src/codepilot/extension.py` – `ExtensionRegistry` dataclass with `register(name, factory)` and `load(app)` using `importlib.metadata.entry_points`
- Added `[project.entry-points."codepilot.extensions"]` section to `pyproject.toml` with commented-out entries for `mcp` and `telemetry`
- Verified: `python -c "from codepilot.extension import ExtensionRegistry; r = ExtensionRegistry(); print('OK')"` → OK
- Committed with `feat: add extension registry for plugin system`

### Files changed
- Created: `src/codepilot/extension.py`
- Modified: `pyproject.toml`