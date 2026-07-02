### Task 2.3: 拆分 security 实现与协议

**Files:**
- Create: `src/codepilot/security/_protocols.py`
- Modify: `src/codepilot/security/__init__.py`

- [ ] **Step 1: 创建 `src/codepilot/security/_protocols.py`**
```python
from codepilot.protocols._security import ApprovalInterface, SandboxInterface

__all__ = [
    "ApprovalInterface",
    "SandboxInterface",
]
```

- [ ] **Step 2: 更新 `security/__init__.py` 暴露协议**
```python
from codepilot.security._protocols import ApprovalInterface, SandboxInterface
from codepilot.security.approval import ApprovalManager
from codepilot.security.sandbox import Sandbox, ValidationResult

__all__ = [
    "ApprovalInterface", "ApprovalManager",
    "Sandbox", "SandboxInterface", "ValidationResult",
]
```

- [ ] **Step 3: 验证 import**
```bash
python -c "from codepilot.security import ApprovalInterface, SandboxInterface, Sandbox, ApprovalManager; print('OK')"
```
Expected: `OK`

- [ ] **Step 4: 提交**
```bash
git add src/codepilot/security/_protocols.py src/codepilot/security/__init__.py
git commit -m "refactor(security): expose interfaces via _protocols.py"
```

---

### Task 2.4: 为 Business Layer 子包添加 _protocols.py
