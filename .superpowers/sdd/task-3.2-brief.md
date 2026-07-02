### Task 3.2: 将 mcp 注册为可选扩展

**Files:**
- Create: `src/codepilot/mcp/plugin.py`
- Modify: `src/codepilot/app_factory.py`

- [ ] **Step 1: 创建 `src/codepilot/mcp/plugin.py`**
```python
from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from codepilot.app import App


def register(app: "App") -> None:
    from codepilot.mcp.client import MCPClientManager
    app.mcp_client = MCPClientManager(
        servers=app.config.mcp.servers if hasattr(app.config, "mcp") else [],
        sandbox=app.sandbox,
        approval=app.approval,
    )
```

- [ ] **Step 2: 修改 `app_factory.py` 中 MCP 初始化逻辑为惰性加载**

将硬 import 改为尝试导入：
```python
def setup_mcp_if_available(app: "App") -> None:
    try:
        from codepilot.mcp.plugin import register as register_mcp
        register_mcp(app)
    except ImportError:
        pass
```

- [ ] **Step 3: 提交**
```bash
git add src/codepilot/mcp/plugin.py src/codepilot/app_factory.py
git commit -m "feat(mcp): register MCP as optional extension via plugin system"
```

---

### Task 3.3: 将 telemetry 注册为可选扩展
