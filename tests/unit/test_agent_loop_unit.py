"""AgentLoop 单元测试：覆盖未覆盖的错误处理、工具执行分发、UI 回调路径。

覆盖范围（对应 coverage 报告中的未覆盖行）：
- _execute_tool：超时重试（幂等/非幂等）、指标记录、异常处理
- _inject_trace_id：有效/无效 span 场景
- _execute_tools：并发（只读）vs 串行（非幂等）分发、取消检查
- max_tool_calls_per_turn 上限触发错误通知
- ProviderError / 通用异常的错误传播
- _emit_* 回调：ui_callback=None（no-op）与 ui_callback 设置
- 多轮上下文累积
- COST_TOTAL 指标记录（_call_provider 中 Usage 事件触发）
"""

from __future__ import annotations

import asyncio
import json
import time
from typing import Any
from unittest.mock import MagicMock, patch

import pytest
import structlog

from codepilot.agent.loop import AgentLoop
from codepilot.config import ContextConfig
from codepilot.context.manager import ContextManager
from codepilot.context.token_counter import TokenCounter
from codepilot.exceptions import ProviderError
from codepilot.providers.base import (
    Done,
    TextDelta,
    ToolCall,
    Usage,
)
from codepilot.rate_limiter import llm_rate_limiter, tool_rate_limiter
from codepilot.telemetry import _inject_trace_id
from codepilot.tools.registry import ToolRegistry, ToolResult

# ============================================================================
# Mock 组件
# ============================================================================


class _MockUICallback:
    """收集 UI 事件用于断言。"""

    def __init__(self) -> None:
        self.text_deltas: list[str] = []
        self.thinking_deltas: list[str] = []
        self.tool_calls: list[tuple[str, dict[str, Any]]] = []
        self.tool_results: list[tuple[str, str, bool]] = []
        self.errors: list[str] = []
        self.usage_events: list[tuple[int, int]] = []
        self.turn_ends: int = 0

    async def on_text_delta(self, text: str) -> None:
        self.text_deltas.append(text)

    async def on_thinking_delta(self, text: str) -> None:
        self.thinking_deltas.append(text)

    async def on_tool_call(self, name: str, arguments: dict[str, Any]) -> None:
        self.tool_calls.append((name, arguments))

    async def on_tool_result(self, name: str, result: str, success: bool) -> None:
        self.tool_results.append((name, result, success))

    async def on_usage(self, input_tokens: int, output_tokens: int) -> None:
        self.usage_events.append((input_tokens, output_tokens))

    async def on_error(self, error: str) -> None:
        self.errors.append(error)

    async def on_turn_end(self) -> None:
        self.turn_ends += 1


class _ScriptedProvider:
    """按预设序列返回 AgentEvent 的 mock provider。

    每次 chat() 调用按顺序消费 sequences 中的一个序列。
    可选在指定调用次数时抛出异常。
    """

    model = "test-model"

    def __init__(
        self,
        sequences: list[list[Any]] | None = None,
        raise_exc: Exception | None = None,
        raise_on_call: int | None = None,
    ) -> None:
        self._sequences = sequences or []
        self._raise_exc = raise_exc
        self._raise_on_call = raise_on_call
        self.call_count: int = 0
        self.captured_system_prompts: list[str] = []

    async def chat(
        self,
        messages: list[Any],
        tools: list[dict[str, Any]] | None = None,
        system_prompt: str = "",
        stream: bool = True,
    ) -> Any:
        self.captured_system_prompts.append(system_prompt)
        if self._raise_exc is not None and self.call_count == self._raise_on_call:
            self.call_count += 1
            raise self._raise_exc
        idx = min(self.call_count, len(self._sequences) - 1) if self._sequences else 0
        events = self._sequences[idx] if self._sequences else []
        self.call_count += 1
        for event in events:
            yield event

    def format_assistant_message(
        self,
        text: str,
        tool_calls: list[ToolCall],
    ) -> dict[str, Any]:
        """返回 OpenAI 风格的 assistant 消息。"""
        msg: dict[str, Any] = {"role": "assistant", "content": text}
        if tool_calls:
            msg["tool_calls"] = [
                {
                    "id": tc.id,
                    "type": "function",
                    "function": {
                        "name": tc.name,
                        "arguments": json.dumps(tc.arguments),
                    },
                }
                for tc in tool_calls
            ]
        return msg

    def format_tool_result(
        self,
        role: str,
        tool_call_id: str,
        content: str,
    ) -> dict[str, Any]:
        """返回 OpenAI 风格的工具结果消息。"""
        return {
            "role": role,
            "tool_call_id": tool_call_id,
            "content": content,
        }


class _StubTool:
    """可配置的 stub 工具，用于 _execute_tool 测试。

    支持行为模式：
    - ok: 返回指定 ToolResult
    - raise: 总是抛出指定异常
    - raise_then_ok: 第一次抛出异常，后续返回成功结果（用于测试重试）
    """

    def __init__(
        self,
        name: str = "stub",
        idempotent: bool = False,
    ) -> None:
        self.name = name
        self.idempotent = idempotent
        self.execute_calls: list[dict[str, Any]] = []
        self._behavior: tuple[str, ...] | None = None

    def set_ok(self, result: ToolResult | None = None) -> None:
        self._behavior = ("ok", result or ToolResult.ok("ok"))

    def set_raise(self, exc: Exception) -> None:
        self._behavior = ("raise", exc)

    def set_raise_then_ok(
        self,
        exc: Exception,
        result: ToolResult | None = None,
    ) -> None:
        self._behavior = (
            "raise_then_ok",
            exc,
            result or ToolResult.ok("recovered"),
        )

    async def execute(
        self,
        arguments: dict[str, Any],
        sandbox: Any = None,
        approval: Any = None,
    ) -> ToolResult:
        self.execute_calls.append(
            {"arguments": arguments, "sandbox": sandbox, "approval": approval}
        )
        if self._behavior is None:
            return ToolResult.ok("ok")
        kind = self._behavior[0]
        if kind == "ok":
            return self._behavior[1]  # type: ignore[return-value]
        if kind == "raise":
            raise self._behavior[1]  # type: ignore[misc]
        if kind == "raise_then_ok":
            exc = self._behavior[1]  # type: ignore[misc]
            result = self._behavior[2]  # type: ignore[assignment]
            self._behavior = ("ok", result)
            raise exc
        return ToolResult.ok("ok")


class _TimingTool:
    """记录执行时间用于并发/串行验证。"""

    def __init__(
        self,
        name: str,
        delay: float = 0.0,
        idempotent: bool = False,
    ) -> None:
        self.name = name
        self.idempotent = idempotent
        self._delay = delay
        self.start_times: list[float] = []
        self.end_times: list[float] = []
        self.executed: bool = False

    async def execute(
        self,
        arguments: dict[str, Any],
        sandbox: Any = None,
        approval: Any = None,
    ) -> ToolResult:
        self.start_times.append(time.monotonic())
        self.executed = True
        if self._delay:
            await asyncio.sleep(self._delay)
        self.end_times.append(time.monotonic())
        return ToolResult.ok(f"{self.name} result")


# ============================================================================
# Fixtures
# ============================================================================


@pytest.fixture(autouse=True)
def _reset_rate_limiters() -> Any:
    """每个测试前后重置速率限制器，避免跨测试状态污染。"""
    llm_rate_limiter.reset()
    tool_rate_limiter.reset()
    yield
    llm_rate_limiter.reset()
    tool_rate_limiter.reset()


@pytest.fixture
def clear_contextvars() -> Any:
    """每个测试前后清理 structlog contextvars。"""
    structlog.contextvars.clear_contextvars()
    yield
    structlog.contextvars.clear_contextvars()


def _make_context_manager() -> ContextManager:
    """创建测试用 ContextManager（默认配置，无压缩器）。"""
    return ContextManager(
        config=ContextConfig(),
        token_counter=TokenCounter(),
        compressor=None,
        system_prompt="",
    )


def _make_loop(
    provider: _ScriptedProvider | None = None,
    context_manager: ContextManager | None = None,
    tool_registry: ToolRegistry | None = None,
    **kwargs: Any,
) -> AgentLoop:
    """创建测试用 AgentLoop。"""
    if provider is None:
        provider = _ScriptedProvider(
            sequences=[[TextDelta(text="ok"), Done(stop_reason="end_turn")]]
        )
    return AgentLoop(
        provider=provider,
        context_manager=context_manager or _make_context_manager(),
        tool_registry=tool_registry or ToolRegistry(),
        system_prompt="test",
        **kwargs,
    )


# ============================================================================
# 测试用例
# ============================================================================


class TestExecuteTool:
    """_execute_tool 方法测试：超时重试、指标记录、异常处理。"""

    async def test_idempotent_timeout_retry(self) -> None:
        """幂等工具超时自动重试一次，重试成功返回正常结果。"""
        tool = _StubTool(name="read_file", idempotent=True)
        tool.set_raise_then_ok(TimeoutError("timed out"), ToolResult.ok("recovered"))
        registry = ToolRegistry()
        registry.register(tool)

        loop = _make_loop(tool_registry=registry)
        tc = ToolCall(id="c1", name="read_file", arguments={"path": "a.py"})

        result = await loop._execute_tool(tc)

        assert result.success is True
        assert result.data == "recovered"
        assert len(tool.execute_calls) == 2  # 原始 + 重试

    async def test_non_idempotent_timeout_no_retry(self) -> None:
        """非幂等工具超时不重试，返回 fail 结果。"""
        tool = _StubTool(name="write_file", idempotent=False)
        tool.set_raise(TimeoutError("timed out"))
        registry = ToolRegistry()
        registry.register(tool)

        loop = _make_loop(tool_registry=registry)
        tc = ToolCall(id="c1", name="write_file", arguments={"path": "a.py"})

        result = await loop._execute_tool(tc)

        assert result.success is False
        assert "timed out" in (result.error or "")
        assert "non-idempotent" in (result.error or "")
        assert len(tool.execute_calls) == 1  # 无重试

    async def test_idempotent_timeout_retry_also_fails(self) -> None:
        """幂等工具超时重试也失败时返回 fail 结果。"""
        tool = _StubTool(name="read_file", idempotent=True)
        tool.set_raise(TimeoutError("timed out"))  # 总是抛出
        registry = ToolRegistry()
        registry.register(tool)

        loop = _make_loop(tool_registry=registry)
        tc = ToolCall(id="c1", name="read_file", arguments={"path": "a.py"})

        result = await loop._execute_tool(tc)

        assert result.success is False
        assert "retry failed" in (result.error or "")
        assert len(tool.execute_calls) == 2  # 原始 + 重试

    async def test_generic_exception_returns_fail(self) -> None:
        """工具抛出通用异常时返回 fail 结果。"""
        tool = _StubTool(name="stub", idempotent=False)
        tool.set_raise(RuntimeError("boom"))
        registry = ToolRegistry()
        registry.register(tool)

        loop = _make_loop(tool_registry=registry)
        tc = ToolCall(id="c1", name="stub", arguments={})

        result = await loop._execute_tool(tc)

        assert result.success is False
        assert "boom" in (result.error or "")

    async def test_unknown_tool_returns_fail(self) -> None:
        """未知工具名返回 fail 结果。"""
        loop = _make_loop(tool_registry=ToolRegistry())
        tc = ToolCall(id="c1", name="nonexistent", arguments={})

        result = await loop._execute_tool(tc)

        assert result.success is False
        assert "unknown tool" in (result.error or "")

    async def test_records_tool_duration_and_calls_metrics(self) -> None:
        """_execute_tool 记录 TOOL_DURATION 和 TOOL_CALLS_TOTAL 指标。"""
        tool = _StubTool(name="stub", idempotent=False)
        tool.set_ok(ToolResult.ok("done"))
        registry = ToolRegistry()
        registry.register(tool)

        loop = _make_loop(tool_registry=registry)
        tc = ToolCall(id="c1", name="stub", arguments={})

        with (
            patch("codepilot.agent.tool_executor.TOOL_DURATION") as mock_dur,
            patch("codepilot.agent.tool_executor.TOOL_CALLS_TOTAL") as mock_calls,
        ):
            await loop._execute_tool(tc)

        mock_dur.labels.assert_called_once_with(tool="stub")
        mock_dur.labels.return_value.observe.assert_called_once()
        mock_calls.labels.assert_called_once_with(tool="stub", status="success")
        mock_calls.labels.return_value.inc.assert_called_once()

    async def test_records_error_status_on_exception(self) -> None:
        """工具异常时 TOOL_CALLS_TOTAL 记录 error 状态。"""
        tool = _StubTool(name="stub", idempotent=False)
        tool.set_raise(RuntimeError("fail"))
        registry = ToolRegistry()
        registry.register(tool)

        loop = _make_loop(tool_registry=registry)
        tc = ToolCall(id="c1", name="stub", arguments={})

        with patch("codepilot.agent.tool_executor.TOOL_CALLS_TOTAL") as mock_calls:
            await loop._execute_tool(tc)

        mock_calls.labels.assert_called_with(tool="stub", status="error")

    async def test_records_error_status_on_non_idempotent_timeout(self) -> None:
        """非幂等工具超时时 TOOL_CALLS_TOTAL 记录 error 状态。"""
        tool = _StubTool(name="write_file", idempotent=False)
        tool.set_raise(TimeoutError("timed out"))
        registry = ToolRegistry()
        registry.register(tool)

        loop = _make_loop(tool_registry=registry)
        tc = ToolCall(id="c1", name="write_file", arguments={"path": "a.py"})

        with patch("codepilot.agent.tool_executor.TOOL_CALLS_TOTAL") as mock_calls:
            await loop._execute_tool(tc)

        mock_calls.labels.assert_called_with(tool="write_file", status="error")


class TestInjectTraceId:
    """_inject_trace_id 测试：有效/无效 span 场景。"""

    def test_injects_trace_id_with_valid_span(self, clear_contextvars: Any) -> None:
        """有效 span_context 时将 trace_id 注入 contextvars。"""
        mock_span_context = MagicMock()
        mock_span_context.is_valid = True
        mock_span_context.trace_id = 12345678901234567890

        mock_span = MagicMock()
        mock_span.get_span_context.return_value = mock_span_context

        with patch("opentelemetry.trace.get_current_span", return_value=mock_span):
            _inject_trace_id(mock_span)

            ctx = structlog.contextvars.get_contextvars()
            assert "trace_id" in ctx
            expected = format(12345678901234567890, "032x")
            assert ctx["trace_id"] == expected

    def test_noop_with_invalid_span(self, clear_contextvars: Any) -> None:
        """span_context 无效时不注入 trace_id。"""
        mock_span_context = MagicMock()
        mock_span_context.is_valid = False
        mock_span = MagicMock()
        mock_span.get_span_context.return_value = mock_span_context

        with patch("opentelemetry.trace.get_current_span", return_value=mock_span):
            _inject_trace_id(mock_span)

            ctx = structlog.contextvars.get_contextvars()
            assert "trace_id" not in ctx

    def test_noop_when_otel_unavailable(self, clear_contextvars: Any) -> None:
        """OTEL 不可用时直接返回，不抛异常。"""
        with patch("codepilot.telemetry._OTEL_AVAILABLE", False):
            _inject_trace_id(None)  # type: ignore[arg-type]

            ctx = structlog.contextvars.get_contextvars()
            assert "trace_id" not in ctx


class TestExecuteToolsDispatch:
    """_execute_tools 分发测试：并发（只读）vs 串行（非幂等）、取消检查。"""

    async def test_concurrent_readonly_tools(self) -> None:
        """只读工具通过 asyncio.gather 并发执行。"""
        tool_a = _TimingTool(name="read_file", delay=0.15)
        tool_b = _TimingTool(name="search_code", delay=0.15)
        registry = ToolRegistry()
        registry.register(tool_a)
        registry.register(tool_b)

        loop = _make_loop(tool_registry=registry, ui_callback=_MockUICallback())
        tool_calls = [
            ToolCall(id="c1", name="read_file", arguments={"path": "a.py"}),
            ToolCall(
                id="c2",
                name="search_code",
                arguments={"pattern": "foo"},
            ),
        ]

        start = time.monotonic()
        result = await loop._execute_tools(tool_calls, 0)
        elapsed = time.monotonic() - start

        # 并发执行：总耗时应远小于两个工具延迟之和（0.30s）
        assert elapsed < 0.28
        assert tool_a.executed is True
        assert tool_b.executed is True
        assert result.early_return is None
        # 验证执行时间重叠（并发标志）
        assert tool_b.start_times[0] < tool_a.end_times[0]

    async def test_serial_non_readonly_tools(self) -> None:
        """非幂等工具串行执行。"""
        tool_a = _TimingTool(name="write_file", delay=0.1)
        tool_b = _TimingTool(name="edit_file", delay=0.1)
        registry = ToolRegistry()
        registry.register(tool_a)
        registry.register(tool_b)

        loop = _make_loop(tool_registry=registry, ui_callback=_MockUICallback())
        tool_calls = [
            ToolCall(
                id="c1",
                name="write_file",
                arguments={"path": "a.py", "content": "x"},
            ),
            ToolCall(id="c2", name="edit_file", arguments={"path": "b.py"}),
        ]

        await loop._execute_tools(tool_calls, 0)

        # 串行执行：tool_b 在 tool_a 完成后才开始
        assert tool_a.executed is True
        assert tool_b.executed is True
        assert tool_b.start_times[0] >= tool_a.end_times[0]

    async def test_cancel_before_execution_returns_early(self) -> None:
        """取消标志在执行前设置时，_execute_tools 提前返回。"""
        tool = _TimingTool(name="write_file", delay=0.0)
        registry = ToolRegistry()
        registry.register(tool)

        loop = _make_loop(tool_registry=registry)
        loop._cancelled = True

        tool_calls = [ToolCall(id="c1", name="write_file", arguments={})]
        result = await loop._execute_tools(tool_calls, 0)

        assert result.early_return == ""
        assert tool.executed is False

    async def test_cancel_between_serial_tools(self) -> None:
        """串行执行中第一个工具触发取消，第二个工具被跳过。"""
        loop = _make_loop(ui_callback=_MockUICallback())

        class _CancellingTool:
            name = "write_file"
            idempotent = False
            executed = False

            async def execute(
                self,
                arguments: dict[str, Any],
                sandbox: Any = None,
                approval: Any = None,
            ) -> ToolResult:
                self.executed = True
                loop._cancelled = True
                return ToolResult.ok("done")

        class _SecondTool:
            name = "edit_file"
            idempotent = False
            executed = False

            async def execute(
                self,
                arguments: dict[str, Any],
                sandbox: Any = None,
                approval: Any = None,
            ) -> ToolResult:
                self.executed = True
                return ToolResult.ok("done")

        first = _CancellingTool()
        second = _SecondTool()
        loop.tool_registry.register(first)
        loop.tool_registry.register(second)

        tool_calls = [
            ToolCall(id="c1", name="write_file", arguments={}),
            ToolCall(id="c2", name="edit_file", arguments={}),
        ]

        await loop._execute_tools(tool_calls, 0)

        assert first.executed is True
        assert second.executed is False  # 被取消跳过


class TestToolCallLimit:
    """max_tool_calls_per_turn 上限测试。"""

    async def test_limit_triggers_error_notification(self) -> None:
        """超过上限时触发错误通知并提前返回。"""
        tool = _StubTool(name="read_file", idempotent=True)
        tool.set_ok()
        registry = ToolRegistry()
        registry.register(tool)

        ui = _MockUICallback()
        loop = _make_loop(
            tool_registry=registry,
            ui_callback=ui,
            max_tool_calls_per_turn=1,
        )

        # max=1, 2 个 tool_calls → 第二个触发上限
        tool_calls = [
            ToolCall(id="c1", name="read_file", arguments={"path": "a"}),
            ToolCall(id="c2", name="read_file", arguments={"path": "b"}),
        ]

        result = await loop._execute_tools(tool_calls, 0)

        assert result.early_return is not None
        assert "上限" in result.early_return
        assert len(ui.errors) == 1
        assert "上限" in ui.errors[0]
        # 工具未执行（计数阶段即返回）
        assert len(tool.execute_calls) == 0


class TestProviderErrorHandling:
    """Provider 错误处理测试。"""

    async def test_provider_error_propagates_to_ui(self) -> None:
        """ProviderError 异常传播到 UI 回调和返回值。"""
        provider = _ScriptedProvider(
            raise_exc=ProviderError("mock provider error"),
            raise_on_call=0,
        )
        ui = _MockUICallback()
        loop = _make_loop(provider=provider, ui_callback=ui)

        result = await loop.run("trigger error")

        assert "LLM 调用失败" in result
        assert len(ui.errors) == 1
        assert "LLM 调用失败" in ui.errors[0]
        assert ui.turn_ends == 1

    async def test_generic_exception_propagates_and_turn_end_called(
        self,
    ) -> None:
        """通用异常传播出 run()，但 turn_end 仍被调用（finally 块）。"""
        provider = _ScriptedProvider(
            raise_exc=ValueError("unexpected error"),
            raise_on_call=0,
        )
        ui = _MockUICallback()
        loop = _make_loop(provider=provider, ui_callback=ui)

        with pytest.raises(ValueError, match="unexpected error"):
            await loop.run("trigger generic error")

        # turn_end 仍被调用（finally 块）
        assert ui.turn_ends == 1


class TestEmitCallbacks:
    """_emit_* 回调方法测试。"""

    async def test_emit_event_with_none_callback_is_noop(self) -> None:
        """ui_callback=None 时 _emit_event 为 no-op（直接测试 None 检查路径）。

        注意：_emit_* 包装方法在传参时访问 self.ui_callback.on_*，
        当 ui_callback 为 None 时会先抛 AttributeError。_emit_event
        本身的 None 检查（line 1100-1101）通过直接调用 _emit_event 覆盖。
        """
        loop = _make_loop(ui_callback=None)

        # 直接调用 _emit_event，传入 dummy 函数，不访问 ui_callback 属性
        # _emit_event 内部检查 self.ui_callback is None 后提前返回
        async def _dummy_fn(*args: Any, **kwargs: Any) -> None:
            pass

        await loop._emit_event(_dummy_fn, "arg")
        await loop._emit_event(_dummy_fn)

    async def test_emit_with_callback_dispatches(self) -> None:
        """ui_callback 设置时 _emit_* 方法调用对应回调。"""
        ui = _MockUICallback()
        loop = _make_loop(ui_callback=ui)

        await loop._emit_text_delta("hello")
        await loop._emit_thinking_delta("thinking")
        await loop._emit_tool_call("read_file", {"path": "a.py"})
        await loop._emit_tool_result("read_file", "content", True)
        await loop._emit_usage(100, 50)
        await loop._emit_error("oops")
        await loop._emit_turn_end()

        assert ui.text_deltas == ["hello"]
        assert ui.thinking_deltas == ["thinking"]
        assert ui.tool_calls == [("read_file", {"path": "a.py"})]
        assert ui.tool_results == [("read_file", "content", True)]
        assert ui.usage_events == [(100, 50)]
        assert ui.errors == ["oops"]
        assert ui.turn_ends == 1

    async def test_emit_swallows_callback_exception(self) -> None:
        """UI 回调抛异常时不影响主流程（_emit_event 捕获异常）。"""

        class _BrokenCallback:
            async def on_text_delta(self, text: str) -> None:
                raise RuntimeError("broken")

            async def on_thinking_delta(self, text: str) -> None:
                raise RuntimeError("broken")

            async def on_tool_call(self, name: str, arguments: dict[str, Any]) -> None:
                raise RuntimeError("broken")

            async def on_tool_result(
                self, name: str, result: str, success: bool
            ) -> None:
                raise RuntimeError("broken")

            async def on_usage(self, input_tokens: int, output_tokens: int) -> None:
                raise RuntimeError("broken")

            async def on_error(self, error: str) -> None:
                raise RuntimeError("broken")

            async def on_turn_end(self) -> None:
                raise RuntimeError("broken")

        loop = _make_loop(ui_callback=_BrokenCallback())

        # 不抛异常
        await loop._emit_text_delta("text")
        await loop._emit_tool_call("tool", {})
        await loop._emit_turn_end()


class TestMultiTurnContext:
    """多轮上下文累积测试。"""

    async def test_context_accumulates_across_turns(self) -> None:
        """多轮对话消息累积在 context_manager 中。"""
        provider = _ScriptedProvider(
            sequences=[
                [
                    TextDelta(text="response1"),
                    Done(stop_reason="end_turn"),
                ],
                [
                    TextDelta(text="response2"),
                    Done(stop_reason="end_turn"),
                ],
            ]
        )
        cm = _make_context_manager()
        loop = _make_loop(
            provider=provider, context_manager=cm, ui_callback=_MockUICallback()
        )

        await loop.run("first input")
        # 2 条消息：user, assistant
        assert len(cm.messages) == 2
        assert cm.messages[0].role == "user"
        assert cm.messages[0].content == "first input"
        assert cm.messages[1].role == "assistant"

        await loop.run("second input")
        # 4 条消息：user, assistant, user, assistant
        assert len(cm.messages) == 4
        assert cm.messages[2].role == "user"
        assert cm.messages[2].content == "second input"
        assert cm.messages[3].role == "assistant"


class TestCostMetric:
    """COST_TOTAL 指标记录测试（_call_provider 中 Usage 事件触发）。"""

    async def test_cost_total_recorded_on_usage_event(self) -> None:
        """Usage 事件触发 COST_TOTAL 指标记录。"""
        provider = _ScriptedProvider(
            sequences=[
                [
                    Usage(input_tokens=1000, output_tokens=500),
                    TextDelta(text="ok"),
                    Done(stop_reason="end_turn"),
                ],
            ]
        )
        ui = _MockUICallback()
        loop = _make_loop(provider=provider, ui_callback=ui)

        with patch("codepilot.agent.loop.COST_TOTAL") as mock_cost:
            await loop.run("test cost")

        # 验证 COST_TOTAL.labels().inc() 被调用
        provider_name = type(provider).__name__
        mock_cost.labels.assert_called_once_with(
            provider=provider_name, model="test-model"
        )
        expected_cost = 1000 * 3e-6 + 500 * 15e-6
        mock_cost.labels.return_value.inc.assert_called_once_with(expected_cost)

        # Usage 事件也传递给 UI
        assert len(ui.usage_events) == 1
        assert ui.usage_events[0] == (1000, 500)
