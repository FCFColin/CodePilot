from __future__ import annotations

import asyncio
from typing import Any, Callable

import structlog

from codepilot_foundation.protocols._tool import ToolResult

logger = structlog.get_logger(__name__)


class ToolRetryService:
    """工具调用重试服务。

    当工具调用失败时，自动重试最多 max_retries 次，
    使用指数退避策略(base_delay * 2^attempt)，最大延迟 max_delay。
    """

    def __init__(
        self,
        max_retries: int = 2,
        base_delay: float = 0.5,
        max_delay: float = 5.0,
    ) -> None:
        self._max_retries = max_retries
        self._base_delay = base_delay
        self._max_delay = max_delay

    async def execute_with_retry(
        self,
        tool_name: str,
        execute_fn: Callable[[], Any],
    ) -> ToolResult:
        """执行工具并带重试逻辑。

        仅对返回失败结果的调用进行重试；
        抛出异常时立即返回错误，不重试（异常通常表示编程错误而非瞬时故障）。
        """
        last_error: str | None = None

        for attempt in range(self._max_retries + 1):
            if attempt > 0:
                delay = min(self._base_delay * (2 ** (attempt - 1)), self._max_delay)
                logger.info(
                    "重试工具调用",
                    tool=tool_name,
                    attempt=attempt,
                    delay=delay,
                )
                await asyncio.sleep(delay)

            try:
                result = await execute_fn()
                if result.success:
                    return result
                last_error = result.error or "unknown error"
                if attempt >= self._max_retries:
                    return ToolResult.fail(
                        f"tool {tool_name} failed after "
                        f"{self._max_retries} retries: {last_error}"
                    )
            except Exception as e:
                logger.exception("工具执行异常（不重试）", tool=tool_name)
                return ToolResult.fail(f"tool {tool_name} error: {e}")

        return ToolResult.fail(f"tool {tool_name} failed: {last_error or 'unknown'}")
