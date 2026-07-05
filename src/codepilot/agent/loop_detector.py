"""工具调用循环检测器 LoopDetector。

基于滚动哈希窗口检测重复的工具调用模式，防止 Agent 陷入死循环。
支持软警告（soft warning）和硬升级（hard escalation）两级机制。

P0-3: 增强软/硬升级机制（参考 cline 的 LoopDetectionTracker）。
- softWarning：达到软阈值时发出警告，建议 Agent 改变策略
- hardEscalation：达到硬阈值时强制终止
- toolCallSignature：使用排序键去重，避免参数顺序差异导致漏检

从 agent/loop.py 抽出，收敛循环模块体量（见 docs/roadmap.md）。
"""

from __future__ import annotations

import hashlib
import json
from collections import Counter, deque
from enum import Enum
from typing import Any

import structlog

logger = structlog.get_logger(__name__)


class LoopLevel(str, Enum):
    """循环检测级别。"""

    NONE = "none"  # 无循环
    SOFT_WARNING = "soft_warning"  # 软警告：建议改变策略
    HARD_ESCALATION = "hard_escalation"  # 硬升级：强制终止


class LoopDetector:
    """基于滚动哈希窗口的循环检测器。

    替代 difflib.SequenceMatcher，使用 blake2b 哈希进行高效比较。

    两级检测机制（参考 cline 的 LoopDetectionTracker）：
    - soft_warning_threshold：达到此阈值时返回 LoopLevel.SOFT_WARNING，
      Agent 应收到建议改变策略的提示
    - hard_escalation_threshold：达到此阈值时返回 LoopLevel.HARD_ESCALATION，
      Agent 循环应强制终止

    toolCallSignature 使用排序键去重（参考 cline 的排序键去重），
    避免参数顺序差异导致漏检。
    """

    def __init__(
        self,
        window_size: int = 5,
        max_repeats: int = 3,
        soft_warning_threshold: int = 2,
        hard_escalation_threshold: int = 3,
    ) -> None:
        self.window_size = window_size
        self.max_repeats = max_repeats
        self._soft_threshold = soft_warning_threshold
        self._hard_threshold = hard_escalation_threshold
        self._call_hashes: deque[str] = deque(
            maxlen=window_size * max(hard_escalation_threshold, max_repeats)
        )
        self._last_level: LoopLevel = LoopLevel.NONE

    def record_call(self, tool_name: str, arguments: dict[str, Any]) -> bool:
        """记录工具调用，返回 True 表示检测到硬循环（向后兼容）。

        Args:
            tool_name: 工具名称。
            arguments: 工具参数字典。

        Returns:
            True 如果检测到硬循环（HARD_ESCALATION）。
        """
        level = self.record_call_detailed(tool_name, arguments)
        return level == LoopLevel.HARD_ESCALATION

    def record_call_detailed(
        self, tool_name: str, arguments: dict[str, Any]
    ) -> LoopLevel:
        """记录工具调用，返回详细的循环检测级别。

        Args:
            tool_name: 工具名称。
            arguments: 工具参数字典。

        Returns:
            LoopLevel 枚举值（NONE/SOFT_WARNING/HARD_ESCALATION）。
        """
        # 使用排序键生成签名（参考 cline 的排序键去重）
        canonical = self._make_signature(tool_name, arguments)
        call_hash = hashlib.blake2b(canonical.encode(), digest_size=16).hexdigest()
        self._call_hashes.append(call_hash)

        # 统计最近窗口内的重复次数
        window = self.window_size * self._hard_threshold
        recent = list(self._call_hashes)[-window:]
        max_count = max(Counter(recent).values(), default=0)

        if max_count >= self._hard_threshold:
            self._last_level = LoopLevel.HARD_ESCALATION
            logger.error(
                "循环检测：硬升级",
                tool=tool_name,
                repeat_count=max_count,
                threshold=self._hard_threshold,
            )
        elif max_count >= self._soft_threshold:
            self._last_level = LoopLevel.SOFT_WARNING
            logger.warning(
                "循环检测：软警告",
                tool=tool_name,
                repeat_count=max_count,
                threshold=self._soft_threshold,
            )
        else:
            self._last_level = LoopLevel.NONE

        return self._last_level

    @property
    def last_level(self) -> LoopLevel:
        """最近一次检测的循环级别。"""
        return self._last_level

    @property
    def is_soft_warning(self) -> bool:
        """是否处于软警告状态。"""
        return self._last_level == LoopLevel.SOFT_WARNING

    @property
    def is_hard_escalation(self) -> bool:
        """是否处于硬升级状态。"""
        return self._last_level == LoopLevel.HARD_ESCALATION

    def get_soft_warning_message(self) -> str:
        """生成软警告提示消息（注入对话帮助 LLM 改变策略）。"""
        return (
            "[循环检测软警告] 检测到重复的工具调用模式。"
            "请尝试不同的方法：\n"
            "1. 检查工具参数是否正确\n"
            "2. 尝试使用其他工具\n"
            "3. 重新分析问题，制定新策略\n"
            "4. 如果持续失败，请向用户询问"
        )

    @staticmethod
    def _make_signature(tool_name: str, arguments: dict[str, Any]) -> str:
        """生成工具调用签名（排序键去重）。

        参考自 cline 的 toolCallSignature：对参数键排序后序列化，
        避免参数顺序差异导致同一调用产生不同签名。
        """
        return f"{tool_name}:{json.dumps(arguments, sort_keys=True, ensure_ascii=False)}"

    def reset(self) -> None:
        """重置检测器状态。"""
        self._call_hashes.clear()
        self._last_level = LoopLevel.NONE


__all__ = ["LoopDetector", "LoopLevel"]
