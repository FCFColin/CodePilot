### Task 1.3: 抽象 resilience 接口

**Files:**
- Create: `src/codepilot/protocols/_resilience.py`
- Modify: `src/codepilot/resilience.py`

- [ ] **Step 1: 创建 `src/codepilot/protocols/_resilience.py`**
```python
from __future__ import annotations

from typing import Any, Callable, Protocol, runtime_checkable


@runtime_checkable
class CircuitBreakerProtocol(Protocol):
    async def call(self, func: Callable[..., Any], *args: Any, **kwargs: Any) -> Any: ...
    @property
    def is_open(self) -> bool: ...
    def reset(self) -> None: ...
```

- [ ] **Step 2: 修改 `src/codepilot/resilience.py` 导入协议**

- [ ] **Step 3: 验证测试通过**
```bash
cd D:\Project\编码智能体CLI
python -m pytest tests/ -x -q --timeout=30 -k "resilience" 2>&1
```

- [ ] **Step 4: 提交**
```bash
git add src/codepilot/protocols/_resilience.py src/codepilot/resilience.py
git commit -m "refactor(resilience): extract CircuitBreakerProtocol to shared protocols"
```

---

## Phase 2: Core Domain 分离
