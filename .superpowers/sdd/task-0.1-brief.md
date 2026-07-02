### Task 0.1: 创建共享 Protocols 包

**Files:**
- Create: `src/codepilot/protocols/__init__.py`
- Create: `src/codepilot/protocols/_core.py`
- Create: `src/codepilot/protocols/_provider.py`
- Create: `src/codepilot/protocols/_tool.py`
- Create: `src/codepilot/protocols/_security.py`

**Interfaces:**
- Produces: 存放所有跨层 Protocol 和共享类型的独立包

- [ ] **Step 1: 创建 `src/codepilot/protocols/__init__.py`**
```python
# 空包 - 从子模块导入
```

- [ ] **Step 2: 创建 `src/codepilot/protocols/_core.py`**
```python
from dataclasses import dataclass
from typing import Any


@dataclass
class TextDelta:
    text: str


@dataclass
class ThinkingDelta:
    text: str


@dataclass
class ToolCall:
    id: str
    name: str
    arguments: dict[str, Any]


@dataclass
class Usage:
    input_tokens: int
    output_tokens: int


@dataclass
class Done:
    stop_reason: str


AgentEvent = TextDelta | ThinkingDelta | ToolCall | Usage | Done


@dataclass
class Message:
    role: str
    content: Any


@dataclass
class ToolCallResult:
    tool_call_id: str
    content: str
    is_error: bool = False
```

- [ ] **Step 3: 创建 `src/codepilot/protocols/_provider.py`**
```python
from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Any, Protocol, runtime_checkable

from codepilot.protocols._core import AgentEvent, Message, ToolCall, ToolCallResult


@runtime_checkable
class ProviderProtocol(Protocol):
    api_version: str = "v1"

    async def chat(
        self,
        messages: list[Message],
        tools: Any = None,
        system_prompt: str = "",
        stream: bool = True,
    ) -> AsyncIterator[AgentEvent]: ...

    def format_tool_result(
        self, role: str, tool_call_id: str, content: str
    ) -> Any: ...

    def format_assistant_message(
        self, text: str, tool_calls: list[ToolCall]
    ) -> Any: ...

    def native_tools(self, registry: Any) -> list[dict[str, Any]]: ...

    @property
    def tool_result_role(self) -> str: ...
```

- [ ] **Step 4: 创建 `src/codepilot/protocols/_tool.py`**
```python
from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Protocol, runtime_checkable


@dataclass
class ToolResult:
    success: bool
    data: str = ""
    error: str | None = None
    metadata: dict[str, Any] | None = None

    @staticmethod
    def ok(data: str, **metadata: Any) -> ToolResult:
        return ToolResult(success=True, data=data, metadata=metadata or None)

    @staticmethod
    def fail(error: str, **metadata: Any) -> ToolResult:
        return ToolResult(success=False, error=error, metadata=metadata or None)

    def __str__(self) -> str:
        if self.success:
            return self.data
        return f"Error: {self.error}"


@runtime_checkable
class SandboxProtocol(Protocol):
    def validate_path(self, path: str, operation: str = "read") -> Any: ...
    def validate_command(self, command: str) -> Any: ...


@runtime_checkable
class ApprovalProtocol(Protocol):
    async def request_approval(
        self, operation: str, details: dict[str, Any]
    ) -> bool: ...
```

- [ ] **Step 5: 创建 `src/codepilot/protocols/_security.py`**
```python
from __future__ import annotations

from typing import Any, Protocol, runtime_checkable


@runtime_checkable
class SandboxInterface(Protocol):
    def validate_path(self, path: str, operation: str = "read") -> Any: ...
    def validate_command(self, command: str) -> Any: ...


@runtime_checkable
class ApprovalInterface(Protocol):
    async def request_approval(
        self, operation: str, details: dict[str, Any]
    ) -> bool: ...
```

- [ ] **Step 6: 验证协议包的导入无循环依赖**
```bash
cd D:\Project\编码智能体CLI
python -c "from codepilot.protocols._core import *; from codepilot.protocols._provider import *; from codepilot.protocols._tool import *; from codepilot.protocols._security import *; print('OK')"
```
Expected: `OK`

- [ ] **Step 7: 提交**
```bash
git add src/codepilot/protocols/
git commit -m "feat: add shared protocols package for cross-layer interfaces"
```

---

### Task 0.2: 提取 providers 子包协议
