"""工具调用循环检测器 LoopDetector。

基于滚动哈希窗口检测重复的工具调用模式，防止 Agent 陷入死循环。
从 agent/loop.py 抽出，收敛循环模块体量（见 docs/roadmap.md）。
"""

from __future__ import annotations

import hashlib
import json
from collections import Counter, deque
from typing import Any


class LoopDetector:
    """基于滚动哈希窗口的循环检测器，替代 difflib.SequenceMatcher。"""

    def __init__(self, window_size: int = 5, max_repeats: int = 3):
        self.window_size = window_size
        self.max_repeats = max_repeats
        self._call_hashes: deque[str] = deque(maxlen=window_size * max_repeats)

    def record_call(self, tool_name: str, arguments: dict[str, Any]) -> bool:
        """记录工具调用，返回 True 表示检测到循环。"""
        canonical = f"{tool_name}:{json.dumps(arguments, sort_keys=True)}"
        call_hash = hashlib.blake2b(canonical.encode(), digest_size=16).hexdigest()
        self._call_hashes.append(call_hash)

        # 检查最近 window_size 个调用中是否有 max_repeats 个相同的
        recent = list(self._call_hashes)[-self.window_size * self.max_repeats :]
        return max(Counter(recent).values(), default=0) >= self.max_repeats

    def reset(self) -> None:
        """重置检测器状态。"""
        self._call_hashes.clear()


__all__ = ["LoopDetector"]
