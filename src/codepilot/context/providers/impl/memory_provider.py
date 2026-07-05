from __future__ import annotations

from typing import TYPE_CHECKING

from codepilot.context.providers.base import ContextProvider

if TYPE_CHECKING:
    from codepilot.memory.manager import MemoryManager


class MemoryProvider:
    """提供记忆管理器中的跨会话记忆。"""

    name = "memories"
    description = "Cross-session memories"

    def __init__(self, memory_manager: object | None = None) -> None:
        self._memory_manager = memory_manager
        self._cached: str | None = None

    async def get_content(self) -> str:
        if self._memory_manager is None:
            return ""
        if self._cached is not None:
            return self._cached
        # TODO: MemoryManager 没有统一 get_all_memories_text 接口，暂保留原有实现
        try:
            from codepilot.memory.manager import MemoryManager
            if isinstance(self._memory_manager, MemoryManager):
                text = self._memory_manager.get_all_memories_text()
                if text:
                    self._cached = f"## Memories\n{text}"
        except Exception:
            pass
        return self._cached or ""

    async def should_refresh(self) -> bool:
        return False  # 记忆在会话间持久，无需频繁刷新
