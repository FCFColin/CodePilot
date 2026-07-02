"""agent/_compat 向后兼容方法单元测试。

通过 mock AgentLoop 实例验证委托函数是否正确转发参数到服务组件。
"""

from __future__ import annotations

from unittest.mock import AsyncMock, Mock

import pytest

from codepilot.agent._compat import (
    _call_llm_for_retry,
    _call_provider,
    _emit_error,
    _emit_text_delta,
    _emit_thinking_delta,
    _emit_tool_call,
    _emit_tool_result,
    _emit_turn_end,
    _emit_usage,
    _execute_tool,
    _execute_tools,
    _handle_lint_retry,
    _record_session_message,
    _record_tool_call,
    _save_session,
)
from codepilot.providers.base import ToolCall


@pytest.fixture
def mock_loop() -> Mock:
    loop = Mock()
    loop._session_recorder = Mock()
    loop._session_recorder.save_session = AsyncMock()
    loop._ui_events = AsyncMock()
    loop._tool_exec = AsyncMock()
    loop._lint_retry = AsyncMock()
    return loop


class TestSaveSession:
    @pytest.mark.asyncio
    async def test_delegates_to_session_recorder(self, mock_loop: Mock) -> None:
        await _save_session(mock_loop)
        mock_loop._session_recorder.save_session.assert_called_once()


class TestRecordSessionMessage:
    def test_delegates_with_role_and_content(self, mock_loop: Mock) -> None:
        _record_session_message(mock_loop, "user", "hello")
        mock_loop._session_recorder.record_message.assert_called_once_with(
            "user", "hello"
        )


class TestRecordToolCall:
    def test_delegates_with_all_args(self, mock_loop: Mock) -> None:
        _record_tool_call(mock_loop, "read_file", {"path": "x.txt"}, "ok", 100)
        mock_loop._session_recorder.record_tool_call.assert_called_once_with(
            "read_file", {"path": "x.txt"}, "ok", 100
        )


class TestEmitTextDelta:
    @pytest.mark.asyncio
    async def test_delegates(self, mock_loop: Mock) -> None:
        await _emit_text_delta(mock_loop, "hello")
        mock_loop._ui_events.emit_text_delta.assert_called_once_with("hello")


class TestEmitThinkingDelta:
    @pytest.mark.asyncio
    async def test_delegates(self, mock_loop: Mock) -> None:
        await _emit_thinking_delta(mock_loop, "thinking...")
        mock_loop._ui_events.emit_thinking_delta.assert_called_once_with(
            "thinking..."
        )


class TestEmitUsage:
    @pytest.mark.asyncio
    async def test_delegates(self, mock_loop: Mock) -> None:
        await _emit_usage(mock_loop, 100, 50)
        mock_loop._ui_events.emit_usage.assert_called_once_with(100, 50)


class TestEmitError:
    @pytest.mark.asyncio
    async def test_delegates(self, mock_loop: Mock) -> None:
        await _emit_error(mock_loop, "error msg")
        mock_loop._ui_events.emit_error.assert_called_once_with("error msg")


class TestEmitToolCall:
    @pytest.mark.asyncio
    async def test_delegates(self, mock_loop: Mock) -> None:
        await _emit_tool_call(mock_loop, "read_file", {"path": "x.txt"})
        mock_loop._ui_events.emit_tool_call.assert_called_once_with(
            "read_file", {"path": "x.txt"}
        )


class TestEmitToolResult:
    @pytest.mark.asyncio
    async def test_delegates(self, mock_loop: Mock) -> None:
        await _emit_tool_result(mock_loop, "read_file", "content", True)
        mock_loop._ui_events.emit_tool_result.assert_called_once_with(
            "read_file", "content", True
        )


class TestEmitTurnEnd:
    @pytest.mark.asyncio
    async def test_delegates(self, mock_loop: Mock) -> None:
        await _emit_turn_end(mock_loop)
        mock_loop._ui_events.emit_turn_end.assert_called_once()


class TestCallProvider:
    @pytest.mark.asyncio
    async def test_delegates(self, mock_loop: Mock) -> None:
        ctx = [{"role": "user", "content": "hi"}]
        tools = [{"name": "read_file"}]
        await _call_provider(mock_loop, ctx, tools)
        mock_loop._tool_exec.call_provider.assert_called_once_with(ctx, tools)


class TestExecuteTools:
    @pytest.mark.asyncio
    async def test_delegates(self, mock_loop: Mock) -> None:
        tcs = [ToolCall(id="1", name="read", arguments={})]
        await _execute_tools(mock_loop, tcs, 5)
        mock_loop._tool_exec.execute_tools.assert_called_once_with(tcs, 5)


class TestExecuteTool:
    @pytest.mark.asyncio
    async def test_delegates(self, mock_loop: Mock) -> None:
        tc = ToolCall(id="1", name="read", arguments={})
        await _execute_tool(mock_loop, tc)
        mock_loop._tool_exec.execute_tool.assert_called_once_with(tc)


class TestHandleLintRetry:
    @pytest.mark.asyncio
    async def test_delegates(self, mock_loop: Mock) -> None:
        tc = ToolCall(id="1", name="read", arguments={})
        await _handle_lint_retry(mock_loop, tc, "error")
        mock_loop._lint_retry.handle_lint_retry.assert_called_once_with(tc, "error")


class TestCallLLMForRetry:
    @pytest.mark.asyncio
    async def test_delegates(self, mock_loop: Mock) -> None:
        tc = ToolCall(id="1", name="read", arguments={})
        await _call_llm_for_retry(mock_loop, tc)
        mock_loop._lint_retry._call_llm_for_retry.assert_called_once_with(tc)