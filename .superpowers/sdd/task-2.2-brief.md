### Task 2.2: 拆分 tools 实现与协议

**Files:**
- Create: `src/codepilot/tools/_impl/` directory
- Move: 所有单个工具文件到 `_impl/`
- Modify: `tools/registry.py` 更新 import 路径

- [ ] **Step 1: 创建 `_impl` 目录并移动工具文件**
```bash
md src/codepilot/tools/_impl
Move-Item src/codepilot/tools/file_read.py src/codepilot/tools/_impl/file_read.py
Move-Item src/codepilot/tools/file_write.py src/codepilot/tools/_impl/file_write.py
Move-Item src/codepilot/tools/file_edit.py src/codepilot/tools/_impl/file_edit.py
Move-Item src/codepilot/tools/list_files.py src/codepilot/tools/_impl/list_files.py
Move-Item src/codepilot/tools/shell_exec.py src/codepilot/tools/_impl/shell_exec.py
Move-Item src/codepilot/tools/search_code.py src/codepilot/tools/_impl/search_code.py
Move-Item src/codepilot/tools/web_fetch.py src/codepilot/tools/_impl/web_fetch.py
Move-Item src/codepilot/tools/diagnose.py src/codepilot/tools/_impl/diagnose.py
Move-Item src/codepilot/tools/plan_tool.py src/codepilot/tools/_impl/plan_tool.py
Move-Item src/codepilot/tools/_formatting.py src/codepilot/tools/_impl/_formatting.py
```

- [ ] **Step 2: 创建 `src/codepilot/tools/_impl/__init__.py`**
```python
from codepilot.tools._impl.file_read import ReadFileTool
from codepilot.tools._impl.file_write import WriteFileTool
from codepilot.tools._impl.file_edit import EditFileTool
from codepilot.tools._impl.list_files import ListFilesTool
from codepilot.tools._impl.shell_exec import ShellExecTool
from codepilot.tools._impl.search_code import SearchCodeTool
from codepilot.tools._impl.web_fetch import WebFetchTool
from codepilot.tools._impl.diagnose import DiagnoseTool
from codepilot.tools._impl.plan_tool import PlanTool

__all__ = [
    "ReadFileTool", "WriteFileTool", "EditFileTool",
    "ListFilesTool", "ShellExecTool", "SearchCodeTool",
    "WebFetchTool", "DiagnoseTool", "PlanTool",
]
```

- [ ] **Step 3: 修改 `tools/registry.py` 中的 import**
```python
from codepilot.tools._impl import (
    ReadFileTool, WriteFileTool, EditFileTool, ListFilesTool,
    ShellExecTool, SearchCodeTool, WebFetchTool, DiagnoseTool, PlanTool,
)
from codepilot.tools._impl._formatting import OpenAIToolDef, AnthropicToolDef
```

- [ ] **Step 4: 验证测试通过**
```bash
cd D:\Project\编码智能体CLI
python -m pytest tests/ -x -q --timeout=30 -k "tool" 2>&1
```

- [ ] **Step 5: 提交**
```bash
git add src/codepilot/tools/
git commit -m "refactor(tools): split registry from tool implementations in _impl/"
```

---

### Task 2.3: 拆分 security 实现与协议
