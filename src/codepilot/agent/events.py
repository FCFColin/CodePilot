"""Agent 事件类型定义与 UI 事件服务。

汇集所有事件类型（UICallback Protocol、AgentEvent 联合类型）和
UI 事件发射服务（UIEventService），替代原有的 Mixin 模式。
"""

from __future__ import annotations

from typing import Any, Protocol, runtime_checkable

import structlog

logger = structlog.get_logger(__name__)


@runtime_checkable
class UICallback(Protocol):
    """UI 回调协议。由 DisplayManager 实现，由 AgentLoop 通过 UIEventService 调用。"""

    async def on_text_delta(self, text: str) -> None: ...

    async def on_thinking_delta(self, text: str) -> None: ...

    async def on_tool_call(self, name: str, arguments: dict[str, Any]) -> None: ...

    async def on_tool_result(
        self, name: str, result: str, success: bool
    ) -> None: ...

    async def on_usage(self, input_tokens: int, output_tokens: int) -> None: ...

    async def on_error(self, error: str) -> None: ...

    async def on_turn_end(self) -> None: ...


class UIEventService:
    """UI 事件发射服务。

    替代原有的 EventEmitter + UIEventMixin，通过组合注入到 AgentLoop。
    所有 _emit_* 方法静默失败——UI 回调是增强功能，不应中断主流程。
    """

    def __init__(self, ui_callback: UICallback | None = None) -> None:
        self._ui_callback = ui_callback

    @property
    def ui_callback(self) -> UICallback | None:
        return self._ui_callback

    @ui_callback.setter
    def ui_callback(self, value: UICallback | None) -> None:
        self._ui_callback = value

    async def emit_text_delta(self, text: str) -> None:
        if self._ui_callback is None:
            return
        try:
            await self._ui_callback.on_text_delta(text)
        except Exception:
            logger.exception("UI 回调 on_text_delta 失败")

    async def emit_thinking_delta(self, text: str) -> None:
        if self._ui_callback is None:
            return
        try:
            await self._ui_callback.on_thinking_delta(text)
        except Exception:
            logger.exception("UI 回调 on_thinking_delta 失败")

    async def emit_usage(self, input_tokens: int, output_tokens: int) -> None:
        if self._ui_callback is None:
            return
        try:
            await self._ui_callback.on_usage(input_tokens, output_tokens)
        except Exception:
            logger.exception("UI 回调 on_usage 失败")

    async def emit_error(self, error: str) -> None:
        if self._ui_callback is None:
            return
        try:
            await self._ui_callback.on_error(error)
        except Exception:
            logger.exception("UI 回调 on_error 失败")

    async def emit_tool_call(
        self, name: str, arguments: dict[str, Any]
    ) -> None:
        if self._ui_callback is None:
            return
        try:
            await self._ui_callback.on_tool_call(name, arguments)
        except Exception:
            logger.exception("UI 回调 on_tool_call 失败")

    async def emit_tool_result(
        self, name: str, result: str, success: bool
    ) -> None:
        if self._ui_callback is None:
            return
        try:
            await self._ui_callback.on_tool_result(name, result, success)
        except Exception:
            logger.exception("UI 回调 on_tool_result 失败")

    async def emit_turn_end(self) -> None:
        if self._ui_callback is None:
            return
        try:
            await self._ui_callback.on_turn_end()
        except Exception:
            logger.exception("UI 回调 on_turn_end 失败")


__all__ = [
    "UICallback",
    "UIEventService",
]