"""速率限制器。

企业理由：防止意外高额 API 费用，防止工具调用风暴。
在 CLI 单用户场景下限速触发概率低，但作为防御性编程实践必要。
权衡：使用内存计数器（非 Redis），仅适用于单进程场景。
"""

from __future__ import annotations

import time
from collections import defaultdict

import structlog

logger = structlog.get_logger(__name__)


class RateLimiter:
    """基于滑动窗口的速率限制器。

    企业理由：令牌桶/滑动窗口是速率限制的标准实现。
    按维度（用户/IP/端点）分别限速是企业级 API 网关的标配。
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


# 模块级单例
# LLM API 调用限速：默认 10 RPM（防止高额费用）
llm_rate_limiter = RateLimiter(max_requests=10, window_seconds=60)

# 工具调用限速：默认 60 RPM（防止工具调用风暴）
tool_rate_limiter = RateLimiter(max_requests=60, window_seconds=60)


__all__ = ["RateLimiter", "llm_rate_limiter", "tool_rate_limiter"]
