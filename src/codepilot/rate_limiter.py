"""速率限制器。

目的：防止意外高额 API 费用，防止工具调用风暴。
在本地 CLI 单用户场景下限速触发概率低，但作为防御性编程实践保留。
权衡：使用内存计数器（非 Redis），仅适用于单进程场景。
"""

from __future__ import annotations

import time
from collections import defaultdict
from typing import Any

import structlog

logger = structlog.get_logger(__name__)

# ============================================================================
# 具名常量（T19：提取魔法数字）
# ============================================================================

# 默认限速配额（RPM = Requests Per Minute）
_DEFAULT_LLM_RPM = 10  # LLM API 调用：防止高额费用
_DEFAULT_TOOL_RPM = 60  # 工具调用：防止调用风暴
_DEFAULT_WINDOW_SECONDS = 60  # 滑动窗口大小


class RateLimiter:
    """基于滑动窗口的速率限制器。

    令牌桶/滑动窗口是速率限制的标准实现。
    """

    def __init__(
        self,
        max_requests: int = 60,
        window_seconds: int = 60,
    ) -> None:
        """初始化速率限制器。

        Args:
            max_requests: 窗口期内最大请求数。
            window_seconds: 窗口期（秒）。
        """
        self._max_requests = max_requests
        self._window_seconds = window_seconds
        self._requests: dict[str, list[float]] = defaultdict(list)

    def check(self, key: str) -> bool:
        """检查是否允许请求。

        Args:
            key: 限速维度标识（如 "llm:openai" 或 "tool:shell_exec"）。

        Returns:
            True 如果允许请求，False 如果被限速。
        """
        now = time.monotonic()
        window_start = now - self._window_seconds

        # 清理过期记录
        self._requests[key] = [t for t in self._requests[key] if t > window_start]

        if len(self._requests[key]) >= self._max_requests:
            logger.warning(
                "速率限制触发",
                key=key,
                count=len(self._requests[key]),
                max=self._max_requests,
                window=self._window_seconds,
            )
            return False

        self._requests[key].append(now)
        return True

    def reset(self, key: str | None = None) -> None:
        """重置限速计数器。"""
        if key is None:
            self._requests.clear()
        else:
            self._requests.pop(key, None)

    def get_stats(self, key: str | None = None) -> dict[str, Any]:
        """获取限速统计信息。

        Args:
            key: 指定 key 的统计；None 返回所有 key 的统计。

        Returns:
            统计信息字典。
        """
        now = time.monotonic()
        window_start = now - self._window_seconds
        if key is not None:
            active = [t for t in self._requests.get(key, []) if t > window_start]
            return {
                "key": key,
                "current": len(active),
                "max": self._max_requests,
                "window_seconds": self._window_seconds,
            }
        stats: dict[str, Any] = {}
        for k in self._requests:
            active = [t for t in self._requests[k] if t > window_start]
            stats[k] = {
                "current": len(active),
                "max": self._max_requests,
            }
        return stats


# 模块级单例
llm_rate_limiter = RateLimiter(
    max_requests=_DEFAULT_LLM_RPM, window_seconds=_DEFAULT_WINDOW_SECONDS
)

tool_rate_limiter = RateLimiter(
    max_requests=_DEFAULT_TOOL_RPM, window_seconds=_DEFAULT_WINDOW_SECONDS
)


__all__ = [
    "RateLimiter",
    "llm_rate_limiter",
    "tool_rate_limiter",
]
