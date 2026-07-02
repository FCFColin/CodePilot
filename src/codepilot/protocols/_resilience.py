from __future__ import annotations

from typing import Any, Callable, Protocol, runtime_checkable


@runtime_checkable
class CircuitBreakerProtocol(Protocol):
    async def call(self, func: Callable[..., Any], *args: Any, **kwargs: Any) -> Any: ...
    @property
    def is_open(self) -> bool: ...
    def reset(self) -> None: ...
