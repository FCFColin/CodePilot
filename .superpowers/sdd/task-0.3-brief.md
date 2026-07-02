### Task 0.3: 提取 tools 子包协议

**Files:**
- Create: `src/codepilot/tools/_protocols.py`
- Modify: `src/codepilot/tools/registry.py`

- [ ] **Step 1: 创建 `src/codepilot/tools/_protocols.py`**
```python
from codepilot.protocols._tool import ApprovalProtocol, SandboxProtocol, ToolResult

__all__ = [
    "ApprovalProtocol",
    "SandboxProtocol",
    "ToolResult",
]
```

- [ ] **Step 2: 修改 `tools/registry.py`**

移除这些定义（约第 1-30 行）：
- `SandboxProtocol` Protocol 类定义
- `ApprovalProtocol` Protocol 类定义
- `ToolResult` dataclass 类定义

替换为：
```python
from codepilot.protocols._tool import ApprovalProtocol, SandboxProtocol, ToolResult
```

保留 `BaseTool`、`GetContextTool`、`ToolRegistry` 等本地类。

- [ ] **Step 3: 验证现有 import 仍然可用**
```bash
python -c "from codepilot.tools.registry import ToolRegistry, ToolResult, SandboxProtocol, ApprovalProtocol; print('OK')"
```
Expected: `OK`

- [ ] **Step 4: 运行现有测试**
```bash
cd D:\Project\编码智能体CLI
python -m pytest tests/ -x -q --timeout=30 2>&1 | Select-Object -Last 30
```
Expected: 所有测试通过

- [ ] **Step 5: 提交**
```bash
git add src/codepilot/protocols/_tool.py src/codepilot/tools/_protocols.py src/codepilot/tools/registry.py
git commit -m "refactor(tools): extract SandboxProtocol/ApprovalProtocol/ToolResult to shared protocols"
```

---

### Task 0.4: 添加 import-linter 分层规则
