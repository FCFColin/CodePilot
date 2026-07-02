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
