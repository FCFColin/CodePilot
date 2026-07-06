from __future__ import annotations

from typing import Protocol, runtime_checkable


@runtime_checkable
class Subagent(Protocol):
    """子代理协议。任何实现了 run + name + description 的对象都是子代理。"""

    @property
    def name(self) -> str: ...

    @property
    def description(self) -> str: ...

    async def run(self, task: str) -> str:
        """执行任务并返回结果文本。"""
        ...
