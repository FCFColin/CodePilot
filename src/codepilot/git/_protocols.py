from __future__ import annotations

from typing import Any, Protocol, runtime_checkable


@runtime_checkable
class GitManagerProtocol(Protocol):
    def is_repo(self) -> bool: ...
    def commit(self, message: str) -> bool: ...
    def status(self) -> str: ...
