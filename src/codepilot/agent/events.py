"""Agent UI 事件发射器。

将 AgentLoop 的 UI 回调（UICallback Protocol）调用集中到一个轻量对象中。
所有回调调用都包裹在 try/except 中，避免 UI 错误影响 Agent 循环；
ui_callback 为 None 时静默跳过。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

import structlog

if TYPE_CHECKING:
    from codepilot.agent.loop import UICallback

logger = structlog.get_logger(__name__)


class EventEmitter:
    """UICallback 事件发射器。

    持有可选的 ui_callback，对每类事件提供 async 发射方法。
    """

    def __init__(self, ui_callback: UICallback | None) -> None:
        self.ui_callback = ui_callback

    async def emit(self, emit_fn: Any, *args: Any, **kwargs: Any) -> None:
        """安全调用 UI 回调，异常不中断主流程。

        Args:
            emit_fn: ui_callback 上的异步方法（如 on_text_delta）。
            *args, **kwargs: 传递给 emit_fn 的参数。
        """
        if self.ui_callback is None:
            return
        try:
            await emit_fn(*args, **kwargs)
        except Exception:
            logger.debug("UI 回调异常", exc_info=True)

    async def text_delta(self, text: str) -> None:
        """通知流式文本片段。"""
        await self.emit(self.ui_callback.on_text_delta, text)  # type: ignore[union-attr]

    async def thinking_delta(self, text: str) -> None:
        """通知思考过程片段。"""
        await self.emit(self.ui_callback.on_thinking_delta, text)  # type: ignore[union-attr]

    async def tool_call(self, name: str, arguments: dict[str, Any]) -> None:
        """通知工具调用开始。"""
        await self.emit(self.ui_callback.on_tool_call, name, arguments)  # type: ignore[union-attr]

    async def tool_result(self, name: str, result: str, success: bool) -> None:
        """通知工具执行结果。"""
        await self.emit(self.ui_callback.on_tool_result, name, result, success)  # type: ignore[union-attr]

    async def usage(self, input_tokens: int, output_tokens: int) -> None:
        """通知用量信息。"""
        await self.emit(self.ui_callback.on_usage, input_tokens, output_tokens)  # type: ignore[union-attr]

    async def error(self, error: str) -> None:
        """通知错误。"""
        await self.emit(self.ui_callback.on_error, error)  # type: ignore[union-attr]

    async def turn_end(self) -> None:
        """通知单次 run 调用结束。"""
        await self.emit(self.ui_callback.on_turn_end)  # type: ignore[union-attr]


__all__ = ["EventEmitter"]
