from __future__ import annotations

from typing import Any, Protocol, runtime_checkable

from codepilot.providers.base import ToolCall


@runtime_checkable
class AgentLoopProtocol(Protocol):
    async def run(self, user_input: str) -> str: ...


@runtime_checkable
class LintRetryServiceProtocol(Protocol):
    async def handle_lint_retry(self, tc: ToolCall, result: str) -> str: ...


@runtime_checkable
class LoopDetectorProtocol(Protocol):
    def record_call(self, tool_name: str, arguments: dict[str, Any]) -> bool: ...
    def reset(self) -> None: ...
