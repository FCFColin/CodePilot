"""ToolExecService 补充单元测试。

覆盖：call_provider 流式处理、execute_tools 前置检查、_record_tool_outcome 循环检测。
"""

from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock, Mock

import pytest

from codepilot.agent.rate_guard import (
    READONLY_TOOL_NAMES,
    ToolExecService,
    _ProviderCallResult,
    _ToolExecResult,
)
from codepilot_foundation.exceptions import ProviderError
from codepilot.providers.base import (
    Done,
    TextDelta,
    ThinkingDelta,
    ToolCall,
    Usage,
)

_STREAM_COMPLETE_MSG = "\n\n\u26a0\ufe0f \u68c0\u6d4b\u5230\u91cd\u590d\u8c03\u7528\u6a21\u5f0f"
_FORCE_STOP_MSG = "\n\n[\u5f3a\u5236\u7ec8\u6b62\uff1a\u5df2\u8fde\u7eed\u591a\u6b21\u68c0\u6d4b\u5230\u91cd\u590d\u8c03\u7528\u6a21\u5f0f]"


@pytest.fixture
def mock_deps() -> dict:
    provider = Mock()
    context_manager = AsyncMock()
    tool_executor = AsyncMock()
    loop_detector = Mock()
    loop_detector.record_call.return_value = False
    ui_events = AsyncMock()
    session_recorder = Mock()
    lint_retry = AsyncMock()
    lint_retry.handle_lint_retry.return_value = "result"
    return dict(provider=provider, context_manager=context_manager,
                tool_executor=tool_executor, loop_detector=loop_detector,
                ui_events=ui_events, session_recorder=session_recorder,
                lint_retry=lint_retry)


@pytest.fixture
def service(mock_deps: dict) -> ToolExecService:
    return ToolExecService(
        provider=mock_deps["provider"],
        context_manager=mock_deps["context_manager"],
        tool_executor=mock_deps["tool_executor"],
        max_tool_calls_per_turn=10,
        is_cancelled=lambda: False,
        loop_detector=mock_deps["loop_detector"],
        ui_events=mock_deps["ui_events"],
        session_recorder=mock_deps["session_recorder"],
        lint_retry=mock_deps["lint_retry"],
    )


class TestProviderCallResult:
    def test_construction(self) -> None:
        r = _ProviderCallResult("text", "thinking", [], "end_turn", None)
        assert r.accumulated_text == "text"


class TestToolExecResult:
    def test_construction(self) -> None:
        r = _ToolExecResult(5, None)
        assert r.tool_call_count == 5


class TestCallProvider:
    @pytest.mark.asyncio
    async def test_happy_path(self, service: ToolExecService, mock_deps: dict) -> None:
        async def _stream(_messages, **kw):
            yield TextDelta(text="hello")
            yield ThinkingDelta(text="thinking...")
            yield Usage(input_tokens=10, output_tokens=5)
            yield ToolCall(id="1", name="read_file", arguments={"path": "/x"})
            yield Done(stop_reason="tool_use")
        mock_deps["provider"].chat = _stream
        result = await service.call_provider([], [])
        assert result.accumulated_text == "hello"
        assert result.accumulated_thinking == "thinking..."
        assert len(result.tool_calls) == 1
        assert result.stop_reason == "tool_use"

    @pytest.mark.asyncio
    async def test_provider_error(self, service: ToolExecService, mock_deps: dict) -> None:
        async def _stream(_messages, **kw):
            yield TextDelta(text="")
            raise ProviderError("API error")
        mock_deps["provider"].chat = _stream
        result = await service.call_provider([], [])
        assert result.error_msg is not None


class TestExecuteTools:
    @pytest.mark.asyncio
    async def test_exceeds_max(self, service: ToolExecService, mock_deps: dict) -> None:
        service._max_tool_calls_per_turn = 0
        tcs = [ToolCall(id="1", name="read_file", arguments={})]
        result = await service.execute_tools(tcs, 0)
        assert result.early_return is not None

    @pytest.mark.asyncio
    async def test_cancelled(self, service: ToolExecService, mock_deps: dict) -> None:
        service._is_cancelled = lambda: True
        tcs = [ToolCall(id="1", name="read_file", arguments={})]
        result = await service.execute_tools(tcs, 0)
        assert result.early_return == ""

    @pytest.mark.asyncio
    async def test_readonly_parallel(self, service: ToolExecService, mock_deps: dict) -> None:
        mock_deps["tool_executor"].execute_with_timing.return_value = (
            MagicMock(success=True, __str__=lambda s: "ok"), 100)
        tcs = [ToolCall(id="1", name="read_file", arguments={}),
               ToolCall(id="2", name="search_code", arguments={})]
        result = await service.execute_tools(tcs, 0)
        assert result.early_return is None

    @pytest.mark.asyncio
    async def test_non_readonly_sequential(self, service: ToolExecService, mock_deps: dict) -> None:
        mock_deps["tool_executor"].execute_with_timing.return_value = (
            MagicMock(success=True, __str__=lambda s: "ok"), 100)
        tcs = [ToolCall(id="1", name="shell_exec", arguments={"cmd": "ls"})]
        result = await service.execute_tools(tcs, 0)
        assert result.early_return is None

    def test_readonly_names_constant(self) -> None:
        assert "read_file" in READONLY_TOOL_NAMES
        assert "shell_exec" not in READONLY_TOOL_NAMES


class TestRecordToolOutcome:
    @pytest.mark.asyncio
    async def test_loop_detected_message(self, service: ToolExecService, mock_deps: dict) -> None:
        mock_deps["loop_detector"].record_call.return_value = True
        tc = ToolCall(id="1", name="read_file", arguments={})
        ro = MagicMock(success=True, __str__=lambda s: "ok")
        result_str = await service._record_tool_outcome(tc, ro, 0)
        assert "检测到重复调用" in result_str
        assert not service.loop_force_stopped

    @pytest.mark.asyncio
    async def test_loop_detected_force_stop(self, service: ToolExecService, mock_deps: dict) -> None:
        mock_deps["loop_detector"].record_call.return_value = True
        service._loop_force_stop_count = 1
        tc = ToolCall(id="1", name="read_file", arguments={})
        ro = MagicMock(success=True, __str__=lambda s: "ok")
        result_str = await service._record_tool_outcome(tc, ro, 0)
        assert "强制终止" in result_str
        assert service.loop_force_stopped

    @pytest.mark.asyncio
    async def test_loop_detected_property(self, service: ToolExecService) -> None:
        assert not service.loop_detected
        service.loop_detected = True
        assert service.loop_detected