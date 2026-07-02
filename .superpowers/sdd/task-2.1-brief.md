### Task 2.1: 拆分 providers 实现与协议

**Files:**
- Modify: `src/codepilot/providers/base.py` - 已提前处理
- Create: `src/codepilot/providers/_impl/` directory
- Move: `src/codepilot/providers/openai_compat.py` -> `src/codepilot/providers/_impl/openai_compat.py`
- Move: `src/codepilot/providers/anthropic.py` -> `src/codepilot/providers/_impl/anthropic.py`
- Move: `src/codepilot/providers/_request_builder.py` -> `src/codepilot/providers/_impl/_request_builder.py`
- Move: `src/codepilot/providers/_sse_parser.py` -> `src/codepilot/providers/_impl/_sse_parser.py`
- Modify: `src/codepilot/providers/__init__.py`

- [ ] **Step 1: 创建 `_impl` 目录**
```bash
md src/codepilot/providers/_impl
```

- [ ] **Step 2: 移动文件到 `_impl/`**
```bash
Move-Item src/codepilot/providers/openai_compat.py src/codepilot/providers/_impl/openai_compat.py
Move-Item src/codepilot/providers/anthropic.py src/codepilot/providers/_impl/anthropic.py
Move-Item src/codepilot/providers/_request_builder.py src/codepilot/providers/_impl/_request_builder.py
Move-Item src/codepilot/providers/_sse_parser.py src/codepilot/providers/_impl/_sse_parser.py
```

- [ ] **Step 3: 创建 `src/codepilot/providers/_impl/__init__.py`**
```python
from codepilot.providers._impl.openai_compat import OpenAICompatProvider
from codepilot.providers._impl.anthropic import AnthropicProvider

__all__ = [
    "OpenAICompatProvider",
    "AnthropicProvider",
]
```

- [ ] **Step 4: 更新 `providers/__init__.py` 指向新位置**
```python
from codepilot.providers.base import BaseProvider
from codepilot.providers._protocols import (
    AgentEvent, Done, Message, ProviderProtocol,
    TextDelta, ThinkingDelta, ToolCall, ToolCallResult, Usage,
)
from codepilot.providers._impl import AnthropicProvider, OpenAICompatProvider

__all__ = [
    "AgentEvent", "AnthropicProvider", "BaseProvider", "Done",
    "Message", "OpenAICompatProvider", "ProviderProtocol",
    "TextDelta", "ThinkingDelta", "ToolCall", "ToolCallResult", "Usage",
]
```

- [ ] **Step 5: 验证测试通过**
```bash
cd D:\Project\编码智能体CLI
python -m pytest tests/ -x -q --timeout=30 -k "provider" 2>&1
```

- [ ] **Step 6: 提交**
```bash
git add src/codepilot/providers/
git commit -m "refactor(providers): split protocols from implementations in _impl/"
```

---

### Task 2.2: 拆分 tools 实现与协议
