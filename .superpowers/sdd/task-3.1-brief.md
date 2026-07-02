### Task 3.1: 建立插件注册机制

**Files:**
- Modify: `src/codepilot/app.py`
- Modify: `src/codepilot/app_factory.py`
- Create: `src/codepilot/extension.py`
- Modify: `pyproject.toml`

- [ ] **Step 1: 创建 `src/codepilot/extension.py`**
```python
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Callable

ExtensionFactory = Callable[["App"], Any]


@dataclass
class ExtensionRegistry:
    _extensions: dict[str, ExtensionFactory] = field(default_factory=dict)

    def register(self, name: str, factory: ExtensionFactory) -> None:
        self._extensions[name] = factory

    def load(self, app: "App") -> dict[str, Any]:
        from importlib.metadata import entry_points
        results: dict[str, Any] = {}
        eps = entry_points(group="codepilot.extensions")
        for ep in eps:
            factory = ep.load()
            results[ep.name] = factory(app)
        for name, factory in self._extensions.items():
            if name not in results:
                results[name] = factory(app)
        return results
```

- [ ] **Step 2: 在 `pyproject.toml` 中添加扩展注册示例**
```toml
[project.entry-points."codepilot.extensions"]
# mcp = "codepilot_mcp:register"
# telemetry = "codepilot_telemetry:register"
```

- [ ] **Step 3: 提交**
```bash
git add src/codepilot/extension.py pyproject.toml
git commit -m "feat: add extension registry for plugin system"
```

---

### Task 3.2: 将 mcp 注册为可选扩展
