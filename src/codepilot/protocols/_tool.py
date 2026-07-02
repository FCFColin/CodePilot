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
