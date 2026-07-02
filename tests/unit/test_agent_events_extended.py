"""UIEventService 补充单元测试。

覆盖：emit 方法的 happy path、无 callback 时的静默跳过、callback 异常时的容错。
"""

from __future__ import annotations

from unittest.mock import AsyncMock

import pytest

from codepilot.agent.events import UICallback, UIEventService


class _FailingCallback:
    """模拟抛出异常的 callback。"""
    async def on_text_delta(self, text: str) -> None:
        raise RuntimeError("callback failed")


class TestUIEventService:
    """UIEventService 基本功能。"""

    async def test_emit_text_delta_with_callback(self) -> None:
        cb = AsyncMock(spec=UICallback)
        svc = UIEventService(cb)
        await svc.emit_text_delta("hello")
        cb.on_text_delta.assert_called_once_with("hello")

    async def test_emit_thinking_delta(self) -> None:
        cb = AsyncMock(spec=UICallback)
        svc = UIEventService(cb)
        await svc.emit_thinking_delta("thinking...")
        cb.on_thinking_delta.assert_called_once_with("thinking...")

    async def test_emit_usage(self) -> None:
        cb = AsyncMock(spec=UICallback)
        svc = UIEventService(cb)
        await svc.emit_usage(100, 50)
        cb.on_usage.assert_called_once_with(100, 50)

    async def test_emit_error(self) -> None:
        cb = AsyncMock(spec=UICallback)
        svc = UIEventService(cb)
        await svc.emit_error("error msg")
        cb.on_error.assert_called_once_with("error msg")

    async def test_emit_tool_call(self) -> None:
        cb = AsyncMock(spec=UICallback)
        svc = UIEventService(cb)
        await svc.emit_tool_call("read_file", {"path": "/x"})
        cb.on_tool_call.assert_called_once_with("read_file", {"path": "/x"})

    async def test_emit_tool_result(self) -> None:
        cb = AsyncMock(spec=UICallback)
        svc = UIEventService(cb)
        await svc.emit_tool_result("read_file", "content", True)
        cb.on_tool_result.assert_called_once_with("read_file", "content", True)

    async def test_emit_turn_end(self) -> None:
        cb = AsyncMock(spec=UICallback)
        svc = UIEventService(cb)
        await svc.emit_turn_end()
        cb.on_turn_end.assert_called_once()

    async def test_no_callback_skips_safely(self) -> None:
        svc = UIEventService()
        await svc.emit_text_delta("hello")
        await svc.emit_error("err")
        await svc.emit_turn_end()

    async def test_callback_exception_caught(self) -> None:
        svc = UIEventService(_FailingCallback())
        await svc.emit_text_delta("hello")

    async def test_ui_callback_property(self) -> None:
        cb = AsyncMock(spec=UICallback)
        svc = UIEventService()
        assert svc.ui_callback is None
        svc.ui_callback = cb
        assert svc.ui_callback is cb
        svc.ui_callback = None
        assert svc.ui_callback is None