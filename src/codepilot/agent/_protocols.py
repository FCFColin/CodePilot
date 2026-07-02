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
