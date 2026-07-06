from __future__ import annotations

import threading
import time
from dataclasses import dataclass
from typing import Callable


@dataclass
class RunInfo:
    """子代理运行的快照信息。"""
    name: str
    started_at: float


class ActiveTracker:
    """追踪正在运行的子代理，支持 UI 展示和并发安全。"""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._runs: list[RunInfo] = []

    def begin(self, name: str) -> Callable[[], None]:
        """标记子代理开始执行，返回结束回调函数。"""
        info = RunInfo(name=name, started_at=time.time())
        with self._lock:
            self._runs.append(info)

        def _done() -> None:
            with self._lock:
                try:
                    self._runs.remove(info)
                except ValueError:
                    pass
        return _done

    @property
    def active(self) -> list[RunInfo]:
        """返回当前运行中的子代理列表。"""
        with self._lock:
            return list(self._runs)

    @property
    def active_count(self) -> int:
        """返回当前运行中的子代理数量。"""
        with self._lock:
            return len(self._runs)

    @property
    def active_names(self) -> list[str]:
        """返回当前运行中的子代理名称（去重排序）。"""
        return sorted({r.name for r in self.active})


_default_tracker = ActiveTracker()


def get_tracker() -> ActiveTracker:
    """获取全局默认状态追踪器。"""
    return _default_tracker
