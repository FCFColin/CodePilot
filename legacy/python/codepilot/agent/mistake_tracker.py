"""MistakeTracker — 连续错误追踪器。

追踪 Agent 循环中的连续错误（API 错误、无效工具调用、工具执行失败），
达到阈值时触发回调停止执行并通知用户。
在对话中追加恢复通知消息，帮助 LLM 理解之前的错误。

参考：cline 的 MistakeTracker（MistakeReason + maxConsecutiveMistakes
+ onLimitReached + appendRecoveryNotice）。
"""

from __future__ import annotations

import time
from enum import Enum
from typing import Any, Callable

import structlog

logger = structlog.get_logger(__name__)


class MistakeReason(str, Enum):
    """错误原因分类（参考 cline 的 MistakeReason）。"""

    API_ERROR = "api_error"
    INVALID_TOOL_CALL = "invalid_tool_call"
    TOOL_EXECUTION_FAILED = "tool_execution_failed"
    LOOP_DETECTED = "loop_detected"
    PARSE_ERROR = "parse_error"


class MistakeTracker:
    """连续错误追踪器。

    追踪 Agent 循环中的连续错误，达到 max_consecutive_mistakes 时
    触发 on_limit_reached 回调。提供 recovery_notice 生成功能，
    帮助 LLM 理解之前的错误并避免重复。

    使用方式：
    ```python
    tracker = MistakeTracker(max_consecutive_mistakes=3)
    # 记录错误
    if tracker.record_mistake(MistakeReason.API_ERROR, "timeout"):
        # 达到阈值，停止执行
        notice = tracker.get_recovery_notice()
    # 记录成功，重置计数器
    tracker.record_success()
    ```
    """

    def __init__(
        self,
        max_consecutive_mistakes: int = 3,
        on_limit_reached: Callable[[MistakeReason, str], None] | None = None,
    ) -> None:
        self._max: int = max_consecutive_mistakes
        self._on_limit_reached = on_limit_reached
        self._mistakes: list[tuple[MistakeReason, str, float]] = []
        self._limit_reached: bool = False

    @property
    def consecutive_count(self) -> int:
        """当前连续错误数。"""
        return len(self._mistakes)

    @property
    def limit_reached(self) -> bool:
        """是否已达到错误上限。"""
        return self._limit_reached

    @property
    def max_consecutive_mistakes(self) -> int:
        """最大连续错误数。"""
        return self._max

    def record_mistake(
        self,
        reason: MistakeReason,
        detail: str = "",
    ) -> bool:
        """记录一次错误，返回 True 表示已达到上限。

        Args:
            reason: 错误原因分类。
            detail: 错误详情文本。

        Returns:
            True 如果连续错误数已达到上限。
        """
        self._mistakes.append((reason, detail, time.monotonic()))
        count = len(self._mistakes)
        logger.warning(
            "记录连续错误",
            reason=reason.value,
            detail=detail[:200],
            consecutive=count,
            max=self._max,
        )

        if count >= self._max and not self._limit_reached:
            self._limit_reached = True
            logger.error(
                "连续错误达到上限",
                count=count,
                max=self._max,
                reasons=[m[0].value for m in self._mistakes],
            )
            if self._on_limit_reached is not None:
                try:
                    self._on_limit_reached(reason, detail)
                except Exception:
                    logger.exception("on_limit_reached 回调执行失败")
            return True
        return False

    def record_success(self) -> None:
        """记录一次成功操作，重置连续错误计数器。"""
        if self._mistakes:
            logger.info(
                "成功操作，重置连续错误计数器",
                previous_count=len(self._mistakes),
            )
        self._mistakes.clear()
        self._limit_reached = False

    def get_recovery_notice(self) -> str:
        """生成恢复通知消息，注入对话帮助 LLM 理解错误。

        Returns:
            恢复通知文本。无错误时返回空字符串。
        """
        if not self._mistakes:
            return ""

        lines = [
            f"[恢复通知] Agent 在之前的 {len(self._mistakes)} 次尝试中遇到了以下错误："
        ]
        for i, (reason, detail, _) in enumerate(self._mistakes, 1):
            detail_short = detail[:200] if detail else "无详情"
            lines.append(f"  {i}. [{reason.value}] {detail_short}")

        lines.append("")
        lines.append("请仔细分析上述错误原因，避免重复相同的操作。")
        lines.append("如果某个工具持续失败，请尝试其他方法或向用户询问。")

        return "\n".join(lines)

    def get_mistake_summary(self) -> dict[str, Any]:
        """返回错误摘要信息。"""
        return {
            "consecutive_count": len(self._mistakes),
            "max": self._max,
            "limit_reached": self._limit_reached,
            "reasons": [
                {"reason": r.value, "detail": d[:200], "timestamp": t}
                for r, d, t in self._mistakes
            ],
        }

    def reset(self) -> None:
        """重置追踪器状态。"""
        self._mistakes.clear()
        self._limit_reached = False


__all__ = ["MistakeReason", "MistakeTracker"]
