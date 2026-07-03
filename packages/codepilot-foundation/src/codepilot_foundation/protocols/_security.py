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
