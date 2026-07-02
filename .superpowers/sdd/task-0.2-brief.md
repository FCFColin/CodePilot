### Task 0.2: 提取 providers 子包协议

**Files:**
- Create: `src/codepilot/providers/_protocols.py`
- Modify: `src/codepilot/providers/base.py`

- [ ] **Step 1: 创建 `src/codepilot/providers/_protocols.py`**
```python
from codepilot.protocols._core import (
    AgentEvent,
    Done,
    Message,
    TextDelta,
    ThinkingDelta,
    ToolCall,
    ToolCallResult,
    Usage,
)
from codepilot.protocols._provider import ProviderProtocol

__all__ = [
    "AgentEvent",
    "Done",
    "Message",
    "ProviderProtocol",
    "TextDelta",
    "ThinkingDelta",
    "ToolCall",
    "ToolCallResult",
    "Usage",
]
```

- [ ] **Step 2: 修改 `providers/base.py`，从协议包导入类型，BaseProvider 改为继承 ProviderProtocol**

修改：顶部添加
```python
from codepilot.protocols._core import (
    AgentEvent, Done, Message, TextDelta, ThinkingDelta,
    ToolCall, ToolCallResult, Usage,
)
from codepilot.protocols._provider import ProviderProtocol
```

修改 class BaseProvider:
```python
class BaseProvider(ProviderProtocol):
    api_version: str = "v1"

    def native_tools(self, registry: Any = None) -> list[dict[str, Any]]:
        if registry is None:
            return []
        return registry.to_openai_format()

    @property
    def tool_result_role(self) -> str:
        return "tool"

    async def chat(
        self,
        messages: list[Message],
        tools: Any = None,
        system_prompt: str = "",
        stream: bool = True,
    ) -> AsyncIterator[AgentEvent]:
        raise NotImplementedError

    def format_tool_result(
        self, role: str, tool_call_id: str, content: str
    ) -> Any:
        raise NotImplementedError

    def format_assistant_message(
        self, text: str, tool_calls: list[ToolCall]
    ) -> Any:
        raise NotImplementedError
```

保留 `repair_json` 和所有 OpenAI/Anthropic TypedDict。移除 `from abc import ABC, abstractmethod`。

- [ ] **Step 3: 验证现有 import 仍然可用**
```bash
python -c "from codepilot.providers.base import BaseProvider, AgentEvent, ToolCall; print('OK')"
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
git add src/codepilot/providers/_protocols.py src/codepilot/providers/base.py
git commit -m "refactor(providers): extract ProviderProtocol to shared protocols package"
```

---

### Task 0.3: 提取 tools 子包协议
