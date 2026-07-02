# 去耦合计划 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 对 codepilot-cli v0.2.0 单体代码库进行系统化解耦，4 阶段：协议先行 -> Foundation 加固 -> Core Domain 分离 -> 插件化。

**Architecture:** 四层架构（Foundation -> Core Domain -> Business Logic -> App），每层通过 Protocol 隔离；可选模块通过 entry_points 插件化。

**Tech Stack:** Python 3.11+, Pydantic v2, structlog, hatchling, import-linter

## Global Constraints

- Python >=3.11,<3.14
- 所有 Protocol 定义使用 `@runtime_checkable`
- Foundation Layer 零外部依赖（仅 Python 标准库）
- 现有功能行为零变更
- 每阶段完成后所有现有测试必须通过

---

## 文件结构变更总图

### 新建文件
```
src/codepilot/protocols/            # 跨层 Protocol 共享包
  __init__.py                       # 空包
  _core.py                          # 核心数据类型
  _provider.py                      # ProviderProtocol
  _tool.py                          # SandboxProtocol/ApprovalProtocol/ToolResult
  _security.py                      # SandboxInterface/ApprovalInterface

src/codepilot/providers/_protocols.py
src/codepilot/tools/_protocols.py
src/codepilot/security/_protocols.py
src/codepilot/agent/_protocols.py
src/codepilot/context/_protocols.py
src/codepilot/session/_protocols.py
src/codepilot/hooks/_protocols.py
src/codepilot/git/_protocols.py

.import-linter.cfg
```

### 修改文件
```
src/codepilot/providers/base.py     # 重导出 + BaseProvider 改为 Protocol
src/codepilot/tools/registry.py     # 移除本地 Protocol 定义
src/codepilot/app.py                # Constructor Injection
src/codepilot/app_factory.py        # 分层组装工厂
pyproject.toml                      # lint 配置
```

---

## Phase 0: 协议先行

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

**Files:**
- Create: `.import-linter.cfg`
- Modify: `pyproject.toml` (dev deps)
- Modify: `Makefile` (lint target)

- [ ] **Step 1: 创建 `.import-linter.cfg`**
```ini
[importlinter]
root_package = codepilot

[contract:foundation-layer]
name = Foundation Layer: no external deps
type = forbid_route
source = codepilot.exceptions
routes =
    codepilot.exceptions -> codepilot.providers
    codepilot.exceptions -> codepilot.tools
    codepilot.exceptions -> codepilot.agent
    codepilot.exceptions -> codepilot.ui
    codepilot.config -> codepilot.agent
    codepilot.config -> codepilot.tools
    codepilot.config -> codepilot.ui
    codepilot.crypto -> codepilot.providers
    codepilot.crypto -> codepilot.tools
    codepilot.audit -> codepilot.providers
    codepilot.audit -> codepilot.tools

[contract:core-layer]
name = Core Domain Layer: must not depend on Business or UI
type = forbid_route
source = codepilot.providers
routes =
    codepilot.providers -> codepilot.agent
    codepilot.providers -> codepilot.context
    codepilot.providers -> codepilot.session
    codepilot.providers -> codepilot.ui
    codepilot.tools -> codepilot.agent
    codepilot.tools -> codepilot.context
    codepilot.tools -> codepilot.session
    codepilot.tools -> codepilot.ui
    codepilot.security -> codepilot.agent
    codepilot.security -> codepilot.context
    codepilot.security -> codepilot.session
    codepilot.security -> codepilot.ui

[contract:business-layer]
name = Business Logic Layer: must not depend on UI
type = forbid_route
source = codepilot.agent
routes =
    codepilot.agent -> codepilot.ui
    codepilot.context -> codepilot.ui
    codepilot.session -> codepilot.ui
    codepilot.hooks -> codepilot.ui
    codepilot.git -> codepilot.ui

[contract:optional-layer]
name = Optional Layer: must not be hard-imported by core
type = forbid_route
source = codepilot.agent
routes =
    codepilot.agent -> codepilot.mcp
    codepilot.agent -> codepilot.telemetry
```

- [ ] **Step 2: 在 `pyproject.toml` 的 dev 依赖中添加 `import-linter>=1.11`**

查找 `[project.optional-dependencies.dev]` 并在末尾添加 `"import-linter>=1.11"`。

- [ ] **Step 3: 在 Makefile 中添加 lint-imports 目标**
```
.PHONY: lint-imports
lint-imports:
	uv run importlinter lint
```

- [ ] **Step 4: 验证 lint 规则生效**
```bash
cd D:\Project\编码智能体CLI
uv run importlinter lint 2>&1
```
Expected: 输出所有 contract 的检查结果。如有违规，记录为基线，不影响推进。

- [ ] **Step 5: 提交**
```bash
git add .import-linter.cfg pyproject.toml Makefile
git commit -m "chore: add import-linter configuration for layer boundaries"
```

---

## Phase 1: Foundation 加固

### Task 1.1: 清理 exceptions 层次，实现零外部依赖

**Files:**
- Verify: `src/codepilot/exceptions.py` - 确认零外部依赖（当前已满足）
- Check all imports in exceptions.py to ensure no code references outside Foundation

**Interfaces:**
- Produces: 验证 Foundation 模块确实零外部依赖

- [ ] **Step 1: 审查 exceptions.py 的所有 import**
```bash
cd D:\Project\编码智能体CLI
python -c "
import ast, sys
with open('src/codepilot/exceptions.py') as f:
    tree = ast.parse(f.read())
imports = set()
for node in ast.walk(tree):
    if isinstance(node, ast.Import):
        for alias in node.names:
            imports.add(alias.name.split('.')[0])
    elif isinstance(node, ast.ImportFrom):
        if node.module:
            imports.add(node.module.split('.')[0])
stdlib = {'abc', 'typing', 'enum', 'dataclasses', 'functools', 'collections'}
external = imports - stdlib
print(f'External imports: {external}')
if external:
    print('FAIL: exceptions.py has external deps')
    sys.exit(1)
else:
    print('PASS: exceptions.py is zero-external-dep')
"
```
Expected: `PASS: exceptions.py is zero-external-dep`

- [ ] **Step 2: 提交**（如无变更，跳过；如有改进，提交）
```bash
git add src/codepilot/exceptions.py
git commit -m "refactor: ensure exceptions.py has zero external dependencies"
```

---

### Task 1.2: 抽象 crypto 加密接口

**Files:**
- Modify: `src/codepilot/crypto.py`
- Create: `src/codepilot/protocols/_crypto.py`

**Interfaces:**
- Produces: `CryptographerProtocol` 可被 mock 用于测试

- [ ] **Step 1: 创建 `src/codepilot/protocols/_crypto.py`**
```python
from __future__ import annotations

from typing import Protocol, runtime_checkable


@runtime_checkable
class CryptographerProtocol(Protocol):
    def encrypt(self, plaintext: str) -> str: ...
    def decrypt(self, ciphertext: str) -> str: ...
    def rotate_key(self) -> None: ...
```

- [ ] **Step 2: 修改 `src/codepilot/crypto.py`，分离协议与实现**

顶部导入协议：
```python
from codepilot.protocols._crypto import CryptographerProtocol
```

关键类/函数改为显式实现 CryptographerProtocol，不改变行为。

- [ ] **Step 3: 验证测试通过**
```bash
cd D:\Project\编码智能体CLI
python -m pytest tests/ -x -q --timeout=30 -k "crypto" 2>&1
```

- [ ] **Step 4: 提交**
```bash
git add src/codepilot/protocols/_crypto.py src/codepilot/crypto.py
git commit -m "refactor(crypto): extract CryptographerProtocol to shared protocols"
```

---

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

**Files:**
- Create: `src/codepilot/agent/_protocols.py`
- Create: `src/codepilot/context/_protocols.py`
- Create: `src/codepilot/session/_protocols.py`
- Create: `src/codepilot/hooks/_protocols.py`
- Create: `src/codepilot/git/_protocols.py`

- [ ] **Step 1: 创建 `src/codepilot/agent/_protocols.py`**
```python
from __future__ import annotations

from typing import Any, Protocol, runtime_checkable

from codepilot.protocols._core import Message


@runtime_checkable
class AgentLoopProtocol(Protocol):
    async def run(self, user_input: str) -> None: ...
    @property
    def is_running(self) -> bool: ...


@runtime_checkable
class LintRetryServiceProtocol(Protocol):
    async def retry_with_lint_fix(self, result: Any) -> Any: ...


@runtime_checkable
class LoopDetectorProtocol(Protocol):
    def record_tool_call(self, name: str, arguments: dict[str, Any]) -> None: ...
    def should_break_loop(self) -> bool: ...
    def get_breaking_prompt(self) -> str: ...
```

- [ ] **Step 2: 创建 `src/codepilot/context/_protocols.py`**
```python
from __future__ import annotations

from typing import Any, Protocol, runtime_checkable


@runtime_checkable
class ContextManagerProtocol(Protocol):
    def add_message(self, message: Any) -> None: ...
    def get_messages(self) -> list[Any]: ...
    def should_compress(self) -> bool: ...
    def compress(self) -> None: ...
```

- [ ] **Step 3: 创建 `src/codepilot/session/_protocols.py`**
```python
from __future__ import annotations

from typing import Any, Protocol, runtime_checkable


@runtime_checkable
class SessionManagerProtocol(Protocol):
    def start_session(self) -> None: ...
    def end_session(self) -> None: ...
    def add_message(self, message: Any) -> None: ...
    def get_stats(self) -> dict[str, Any]: ...
```

- [ ] **Step 4: 创建 `src/codepilot/hooks/_protocols.py`**
```python
from __future__ import annotations

from typing import Any, Protocol, runtime_checkable


@runtime_checkable
class HookRegistryProtocol(Protocol):
    def register(self, hook: Any) -> None: ...
    async def run_hooks(self, event: str, context: dict[str, Any]) -> list[Any]: ...
```

- [ ] **Step 5: 创建 `src/codepilot/git/_protocols.py`**
```python
from __future__ import annotations

from typing import Any, Protocol, runtime_checkable


@runtime_checkable
class GitManagerProtocol(Protocol):
    def is_repo(self) -> bool: ...
    def commit(self, message: str) -> bool: ...
    def status(self) -> str: ...
```

- [ ] **Step 6: 验证导入**
```bash
cd D:\Project\编码智能体CLI
python -c "
from codepilot.agent._protocols import AgentLoopProtocol
from codepilot.context._protocols import ContextManagerProtocol
from codepilot.session._protocols import SessionManagerProtocol
from codepilot.hooks._protocols import HookRegistryProtocol
from codepilot.git._protocols import GitManagerProtocol
print('OK')
"
```
Expected: `OK`

- [ ] **Step 7: 提交**
```bash
git add src/codepilot/agent/_protocols.py src/codepilot/context/_protocols.py src/codepilot/session/_protocols.py src/codepilot/hooks/_protocols.py src/codepilot/git/_protocols.py
git commit -m "refactor: add _protocols.py for all Business Layer subpackages"
```

---

## Phase 3: Plugin System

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

### Task 4.1: 提取 Foundation 为独立包

**Files:**
- Create: `packages/codepilot-foundation/pyproject.toml`
- Move: Foundation 模块到 `packages/codepilot-foundation/src/codepilot_foundation/`
- Modify: 根 `pyproject.toml` 添加依赖

- [ ] **Step 1: 创建目录结构并移动 Foundation 模块**

- [ ] **Step 2: 创建 pyproject.toml 和 __init__.py**

- [ ] **Step 3: 更新根包的依赖声明**

- [ ] **Step 4: 提交**

### Task 4.2: 提取 Core Domain 为独立包

（类似 Task 4.1 的步骤）

### Task 4.3: 统一 monorepo 编排

（在根 pyproject.toml 中使用 hatchling workspace 配置）

---

## 验证

每阶段完成后运行：
```bash
cd D:\Project\编码智能体CLI
python -m pytest tests/ -x -q --timeout=60 2>&1
python -m importlinter lint 2>&1
```
