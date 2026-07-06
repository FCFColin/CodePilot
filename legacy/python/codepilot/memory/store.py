from __future__ import annotations

from dataclasses import dataclass, field
from typing import Protocol, runtime_checkable


@dataclass
class MemoryEntry:
    """记忆条目。"""
    text: str
    scope: str = "project"
    created_at: str = ""
    tags: list[str] | None = None


@runtime_checkable
class MemoryStore(Protocol):
    """持久化记忆存储协议。

    实现者需提供 save/list/delete/clear 四个操作。
    不限定底层存储（SQLite、JSON 文件、内存等）。
    """

    async def save(self, entry: MemoryEntry) -> None:
        """保存一条记忆。"""
        ...

    async def list(self, scope: str | None = None) -> list[MemoryEntry]:
        """列出记忆，可按 scope 过滤。"""
        ...

    async def delete(self, index: int, scope: str = "project") -> bool:
        """删除指定索引的记忆，返回是否成功。"""
        ...

    async def clear(self) -> None:
        """清除所有记忆。"""
        ...


class NoopMemoryStore:
    """空操作记忆存储（默认 fallback）。"""

    async def save(self, entry: MemoryEntry) -> None:
        pass

    async def list(self, scope: str | None = None) -> list[MemoryEntry]:
        return []

    async def delete(self, index: int, scope: str = "project") -> bool:
        return True

    async def clear(self) -> None:
        pass
