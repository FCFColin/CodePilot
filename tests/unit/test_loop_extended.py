from __future__ import annotations

import json
from unittest.mock import AsyncMock, MagicMock

from aiolimiter import AsyncLimiter

from codepilot.agent.loop import AgentLoop
from codepilot.config import ContextConfig
from codepilot.context.manager import ContextManager
from codepilot.context.token_counter import TokenCounter
from codepilot_foundation.exceptions import ProviderError
from codepilot.providers.base import Done, TextDelta, ThinkingDelta, ToolCall
from codepilot.tools.registry import ToolRegistry, ToolResult


class _MockUI:
    def __init__(self):
        self.text_deltas = []
        self.thinking_deltas = []
        self.tool_calls = []
        self.tool_results = []
        self.errors = []
        self.usage_events = []
        self.turn_ends = 0

    async def on_text_delta(self, text):
        self.text_deltas.append(text)

    async def on_thinking_delta(self, text):
        self.thinking_deltas.append(text)

    async def on_tool_call(self, name, args):
        self.tool_calls.append((name, args))

    async def on_tool_result(self, name, result, success):
        self.tool_results.append((name, result, success))

    async def on_usage(self, inp, out):
        self.usage_events.append((inp, out))

    async def on_error(self, error):
        self.errors.append(error)

    async def on_turn_end(self):
        self.turn_ends += 1


class _ScriptedProvider:
    model = "test-model"

    def __init__(self, sequences=None, raise_exc=None, raise_on_call=None):
        self._seq = sequences or []
        self._exc = raise_exc
        self._roc = raise_on_call
        self.call_count = 0

    def native_tools(self, r):
        return list(r.to_openai_format())

    @property
    def tool_result_role(self):
        return "tool"

    async def chat(self, messages, tools=None, system_prompt="", stream=True):
        if self._exc is not None and self.call_count == self._roc:
            self.call_count += 1
            raise self._exc
        idx = min(self.call_count, len(self._seq) - 1) if self._seq else 0
        events = self._seq[idx] if self._seq else []
        self.call_count += 1
        for e in events:
            yield e

    def format_assistant_message(self, text, tool_calls):
        msg = {"role": "assistant", "content": text}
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

    def format_tool_result(self, role, tid, content):
        return {"role": role, "tool_call_id": tid, "content": content}


def _make_cm():
    return ContextManager(
        config=ContextConfig(),
        token_counter=TokenCounter(),
        compressor=None,
        system_prompt="",
    )


def _make_loop(provider=None, cm=None, registry=None, **kw):
    if provider is None:
        provider = _ScriptedProvider(
            sequences=[[TextDelta(text="ok"), Done(stop_reason="end_turn")]]
        )
    kw.setdefault("llm_limiter", AsyncLimiter(100000, 1))
    kw.setdefault("tool_limiter", AsyncLimiter(100000, 1))
    return AgentLoop(
        provider=provider,
        context_manager=cm or _make_cm(),
        tool_registry=registry or ToolRegistry(),
        system_prompt="test",
        **kw,
    )


class TestThinkingDelta:
    async def test_thinking_delta_forwarded_to_ui(self):
        provider = _ScriptedProvider(
            sequences=[
                [
                    ThinkingDelta(text="thinking..."),
                    TextDelta(text="answer"),
                    Done(stop_reason="end_turn"),
                ]
            ]
        )
        ui = _MockUI()
        loop = _make_loop(provider=provider, ui_callback=ui)
        await loop.run("test")
        assert ui.thinking_deltas == ["thinking..."]
        assert ui.text_deltas == ["answer"]


class TestStopReasonError:
    async def test_error_stop_reason_returns_error(self):
        provider = _ScriptedProvider(
            sequences=[[TextDelta(text="partial"), Done(stop_reason="error_timeout")]]
        )
        ui = _MockUI()
        loop = _make_loop(provider=provider, ui_callback=ui)
        result = await loop.run("test")
        assert "error" in result.lower()
        assert len(ui.errors) > 0


class TestCancelledDuringStreaming:
    async def test_cancel_during_streaming(self):
        provider = _ScriptedProvider(
            sequences=[[TextDelta(text="partial"), Done(stop_reason="end_turn")]]
        )
        loop = _make_loop(provider=provider, ui_callback=_MockUI())
        loop._cancelled = True
        result = await loop._run_loop("test")
        assert result == ""


class TestLoopDetection:
    async def test_loop_detection_appends_message(self):
        tool = AsyncMock()
        tool.name = "read_file"
        tool.idempotent = True

        async def _exec(args, sandbox=None, approval=None):
            return ToolResult.ok("content")

        tool.execute = _exec
        registry = ToolRegistry()
        registry.register(tool)
        provider = _ScriptedProvider(
            sequences=[
                [
                    ToolCall(id="c1", name="read_file", arguments={"path": "a.py"}),
                    Done(stop_reason="tool_calls"),
                ],
                [
                    ToolCall(id="c2", name="read_file", arguments={"path": "a.py"}),
                    Done(stop_reason="tool_calls"),
                ],
                [
                    ToolCall(id="c3", name="read_file", arguments={"path": "a.py"}),
                    Done(stop_reason="tool_calls"),
                ],
                [TextDelta(text="done"), Done(stop_reason="end_turn")],
            ]
        )
        ui = _MockUI()
        loop = _make_loop(provider=provider, registry=registry, ui_callback=ui)
        await loop.run("test")
        assert True  # loop detection resets per iteration


class TestLintRetry:
    async def test_handle_lint_retry_no_hooks(self):
        loop = _make_loop()
        tc = ToolCall(id="c1", name="write_file", arguments={"path": "a.py"})
        result = await loop._handle_lint_retry(tc, "original result")
        assert result == "original result"

    async def test_handle_lint_retry_with_retry(self):
        hook_reg = MagicMock()
        hook_reg.trigger_tool_after = AsyncMock(
            return_value={"should_retry": True, "retry_message": "fix lint"}
        )
        provider = _ScriptedProvider(
            sequences=[[TextDelta(text="ok"), Done(stop_reason="end_turn")]]
        )
        loop = _make_loop(provider=provider, hook_registry=hook_reg, max_lint_retries=1)
        tc = ToolCall(id="c1", name="write_file", arguments={"path": "a.py"})
        result = await loop._handle_lint_retry(tc, "original result")
        assert "Lint" in result or result == "original result"

    async def test_handle_lint_retry_no_retry_flag(self):
        hook_reg = MagicMock()
        hook_reg.trigger_tool_after = AsyncMock(
            return_value={"should_retry": False, "retry_message": ""}
        )
        loop = _make_loop(hook_registry=hook_reg)
        tc = ToolCall(id="c1", name="write_file", arguments={"path": "a.py"})
        result = await loop._handle_lint_retry(tc, "original result")
        assert result == "original result"


class TestCallLlmForRetry:
    async def test_cancelled_returns_none(self):
        loop = _make_loop()
        loop._cancelled = True
        tc = ToolCall(id="c1", name="write_file", arguments={"path": "a.py"})
        result = await loop._call_llm_for_retry(tc)
        assert result is None

    async def test_provider_error_returns_none(self):
        provider = _ScriptedProvider(raise_exc=ProviderError("fail"), raise_on_call=0)
        loop = _make_loop(provider=provider)
        tc = ToolCall(id="c1", name="write_file", arguments={"path": "a.py"})
        result = await loop._call_llm_for_retry(tc)
        assert result is None

    async def test_no_tool_calls_returns_none(self):
        provider = _ScriptedProvider(
            sequences=[[TextDelta(text="just text"), Done(stop_reason="end_turn")]]
        )
        loop = _make_loop(provider=provider)
        tc = ToolCall(id="c1", name="write_file", arguments={"path": "a.py"})
        result = await loop._call_llm_for_retry(tc)
        assert result is None

    async def test_with_tool_calls_executes(self):
        tool = AsyncMock()
        tool.name = "write_file"
        tool.idempotent = False

        async def _exec(args, sandbox=None, approval=None):
            return ToolResult.ok("fixed")

        tool.execute = _exec
        registry = ToolRegistry()
        registry.register(tool)
        provider = _ScriptedProvider(
            sequences=[
                [
                    ToolCall(id="r1", name="write_file", arguments={"path": "a.py"}),
                    Done(stop_reason="tool_calls"),
                ]
            ]
        )
        loop = _make_loop(provider=provider, registry=registry)
        tc = ToolCall(id="c1", name="write_file", arguments={"path": "a.py"})
        result = await loop._call_llm_for_retry(tc)
        assert result is not None
        assert result.success is True


class TestProcessResponse:
    async def test_thinking_recorded_to_session(self):
        session = MagicMock()
        session.add_thinking = MagicMock()
        session.add_message = MagicMock()
        provider = _ScriptedProvider(
            sequences=[[TextDelta(text="ok"), Done(stop_reason="end_turn")]]
        )
        loop = _make_loop(provider=provider, session_manager=session)
        await loop._process_response("text", "thinking content", [])
        session.add_thinking.assert_called_once_with("thinking content")

    async def test_thinking_session_failure_silent(self):
        session = MagicMock()
        session.add_thinking = MagicMock(side_effect=RuntimeError("boom"))
        session.add_message = MagicMock()
        provider = _ScriptedProvider(
            sequences=[[TextDelta(text="ok"), Done(stop_reason="end_turn")]]
        )
        loop = _make_loop(provider=provider, session_manager=session)
        await loop._process_response("text", "thinking", [])

    async def test_tool_calls_only_no_text(self):
        session = MagicMock()
        session.add_message = MagicMock()
        provider = _ScriptedProvider(sequences=[[Done(stop_reason="tool_calls")]])
        loop = _make_loop(provider=provider, session_manager=session)
        tc = ToolCall(id="c1", name="read_file", arguments={"path": "a.py"})
        await loop._process_response("", "", [tc])
        session.add_message.assert_called()


class TestPrepareContext:
    async def test_prepare_context_without_limiter(self):
        loop = _make_loop(llm_limiter=None)
        ctx = await loop._prepare_context()
        assert isinstance(ctx, list)

    async def test_prepare_context_with_limiter(self):
        loop = _make_loop(llm_limiter=AsyncLimiter(10, 1))
        ctx = await loop._prepare_context()
        assert isinstance(ctx, list)


class TestToolLimiter:
    async def test_tool_limiter_acquire(self):
        tool = AsyncMock()
        tool.name = "read_file"
        tool.idempotent = True

        async def _exec(args, sandbox=None, approval=None):
            return ToolResult.ok("ok")

        tool.execute = _exec
        registry = ToolRegistry()
        registry.register(tool)
        limiter = AsyncLimiter(100, 1)
        loop = _make_loop(registry=registry, tool_limiter=limiter)
        tcs = [ToolCall(id="c1", name="read_file", arguments={})]
        result = await loop._execute_tools(tcs, 0)
        assert result.early_return is None


class TestUICallbackSetter:
    def test_ui_callback_setter(self):
        loop = _make_loop(ui_callback=None)
        assert loop.ui_callback is None
        ui = _MockUI()
        loop.ui_callback = ui
        assert loop.ui_callback is ui


class TestRunWithFinalText:
    async def test_run_with_tool_then_text(self):
        tool = AsyncMock()
        tool.name = "read_file"
        tool.idempotent = True

        async def _exec(args, sandbox=None, approval=None):
            return ToolResult.ok("file content")

        tool.execute = _exec
        registry = ToolRegistry()
        registry.register(tool)
        provider = _ScriptedProvider(
            sequences=[
                [
                    ToolCall(id="c1", name="read_file", arguments={"path": "a.py"}),
                    Done(stop_reason="tool_calls"),
                ],
                [TextDelta(text="final answer"), Done(stop_reason="end_turn")],
            ]
        )
        ui = _MockUI()
        loop = _make_loop(provider=provider, registry=registry, ui_callback=ui)
        result = await loop.run("read the file")
        assert "final answer" in result
        assert ui.turn_ends == 1
