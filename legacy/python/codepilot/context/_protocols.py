from __future__ import annotations

from typing import Any, Protocol, runtime_checkable

from codepilot.context.types import CompressionStats
from codepilot.providers.base import Message


@runtime_checkable
class ContextManagerProtocol(Protocol):
    async def add_message(self, role: str, content: Any) -> None: ...
    @property
    def messages(self) -> list[Message]: ...
    async def maybe_compress(self) -> CompressionStats | None: ...
    async def force_compress(self) -> CompressionStats | None: ...
