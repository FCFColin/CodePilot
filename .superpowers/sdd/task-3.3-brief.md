### Task 3.3: 将 telemetry 注册为可选扩展

**Files:**
- Create: `src/codepilot/telemetry/plugin.py`
- Modify: `src/codepilot/app_factory.py`

- [ ] **Step 1: 创建 `src/codepilot/telemetry/plugin.py`**
```python
from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from codepilot.app import App


def register(app: "App") -> None:
    from codepilot.telemetry import init_telemetry
    init_telemetry(app.config)
```

- [ ] **Step 2: 更新 app_factory.py 中 telemetry 的初始化**

- [ ] **Step 3: 提交**
```bash
git add src/codepilot/telemetry/plugin.py src/codepilot/app_factory.py
git commit -m "feat(telemetry): register telemetry as optional extension via plugin system"
```

---

## Phase 4 (可选): 多包拆分
