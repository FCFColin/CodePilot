from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Any, Protocol, runtime_checkable

from codepilot_foundation.protocols._core import AgentEvent, Message, ToolCall, ToolCallResult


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
