### Task 0.4: 添加 import-linter 分层规则

**Files:**
- Create: `.import-linter.cfg`
- Modify: `pyproject.toml` (dev deps)
- Modify: `Makefile` (lint target)

- [ ] **Step 1: 创建 `.import-linter.cfg`**
```ini
[importlinter]
root_package = codepilot

[contract:foundation-layer]
name = Foundation Layer: no external deps
type = forbid_route
source = codepilot.exceptions
routes =
    codepilot.exceptions -> codepilot.providers
    codepilot.exceptions -> codepilot.tools
    codepilot.exceptions -> codepilot.agent
    codepilot.exceptions -> codepilot.ui
    codepilot.config -> codepilot.agent
    codepilot.config -> codepilot.tools
    codepilot.config -> codepilot.ui
    codepilot.crypto -> codepilot.providers
    codepilot.crypto -> codepilot.tools
    codepilot.audit -> codepilot.providers
    codepilot.audit -> codepilot.tools

[contract:core-layer]
name = Core Domain Layer: must not depend on Business or UI
type = forbid_route
source = codepilot.providers
routes =
    codepilot.providers -> codepilot.agent
    codepilot.providers -> codepilot.context
    codepilot.providers -> codepilot.session
    codepilot.providers -> codepilot.ui
    codepilot.tools -> codepilot.agent
    codepilot.tools -> codepilot.context
    codepilot.tools -> codepilot.session
    codepilot.tools -> codepilot.ui
    codepilot.security -> codepilot.agent
    codepilot.security -> codepilot.context
    codepilot.security -> codepilot.session
    codepilot.security -> codepilot.ui

[contract:business-layer]
name = Business Logic Layer: must not depend on UI
type = forbid_route
source = codepilot.agent
routes =
    codepilot.agent -> codepilot.ui
    codepilot.context -> codepilot.ui
    codepilot.session -> codepilot.ui
    codepilot.hooks -> codepilot.ui
    codepilot.git -> codepilot.ui

[contract:optional-layer]
name = Optional Layer: must not be hard-imported by core
type = forbid_route
source = codepilot.agent
routes =
    codepilot.agent -> codepilot.mcp
    codepilot.agent -> codepilot.telemetry
```

- [ ] **Step 2: 在 `pyproject.toml` 的 dev 依赖中添加 `import-linter>=1.11`**

查找 `[project.optional-dependencies.dev]` 并在末尾添加 `"import-linter>=1.11"`。

- [ ] **Step 3: 在 Makefile 中添加 lint-imports 目标**
```
.PHONY: lint-imports
lint-imports:
	uv run importlinter lint
```

- [ ] **Step 4: 验证 lint 规则生效**
```bash
cd D:\Project\编码智能体CLI
uv run importlinter lint 2>&1
```
Expected: 输出所有 contract 的检查结果。如有违规，记录为基线，不影响推进。

- [ ] **Step 5: 提交**
```bash
git add .import-linter.cfg pyproject.toml Makefile
git commit -m "chore: add import-linter configuration for layer boundaries"
```

---

## Phase 1: Foundation 加固
