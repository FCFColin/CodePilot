"""SessionRecorderService 补充单元测试。

覆盖：save_session、record_message、record_tool_call 的各种路径。
"""

from __future__ import annotations

from unittest.mock import AsyncMock, Mock

import pytest

from codepilot.agent.session_recorder import SessionRecorderService


class TestSessionRecorderService:
    """SessionRecorderService 核心功能。"""

    async def test_save_session_success(self) -> None:
        sm = AsyncMock()
        svc = SessionRecorderService(sm)
        await svc.save_session()
        sm.save.assert_called_once()

    async def test_save_session_no_manager(self) -> None:
        svc = SessionRecorderService(None)
        await svc.save_session()

    async def test_save_session_exception_caught(self) -> None:
        sm = AsyncMock()
        sm.save.side_effect = RuntimeError("save failed")
        svc = SessionRecorderService(sm)
        await svc.save_session()

    def test_record_message_success(self) -> None:
        sm = Mock()
        svc = SessionRecorderService(sm)
        svc.record_message("user", "hello")
        sm.add_message.assert_called_once_with("user", "hello")

    def test_record_message_no_manager(self) -> None:
        svc = SessionRecorderService(None)
        svc.record_message("user", "hello")

    def test_record_message_exception_caught(self) -> None:
        sm = Mock()
        sm.add_message.side_effect = RuntimeError("add failed")
        svc = SessionRecorderService(sm)
        svc.record_message("user", "hello")

    def test_record_tool_call_success(self) -> None:
        sm = Mock()
        svc = SessionRecorderService(sm)
        svc.record_tool_call("read_file", {"path": "/x"}, "result", 100)
        sm.record_tool_call.assert_called_once_with(
            tool_name="read_file", arguments={"path": "/x"},
            result="result", duration_ms=100,
        )

    def test_record_tool_call_no_manager(self) -> None:
        svc = SessionRecorderService(None)
        svc.record_tool_call("read_file", {}, "ok", 0)

    def test_record_tool_call_exception_caught(self) -> None:
        sm = Mock()
        sm.record_tool_call.side_effect = RuntimeError("record failed")
        svc = SessionRecorderService(sm)
        svc.record_tool_call("read_file", {}, "ok", 0)