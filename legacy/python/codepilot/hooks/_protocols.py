from __future__ import annotations

from typing import Any, Protocol, runtime_checkable


@runtime_checkable
class HookRegistryProtocol(Protocol):
    def register(self, hook: Any) -> None: ...
    async def run_hooks(self, event: str, context: dict[str, Any]) -> list[Any]: ...
