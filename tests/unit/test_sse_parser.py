from __future__ import annotations

import pytest

from codepilot_foundation.exceptions import ProviderError
from codepilot.providers._impl._sse_parser import (
    iter_non_stream_anthropic,
    iter_non_stream_openai,
    iter_stream_anthropic,
    iter_stream_openai,
)
from codepilot.providers.base import Done, TextDelta, ThinkingDelta, ToolCall, Usage


class _MockMsg:
    def __init__(self, usage=None):
        self.usage = usage


class _MockUsage:
    def __init__(self, input_tokens=10, output_tokens=20):
        self.input_tokens = input_tokens
        self.output_tokens = output_tokens


class _MockEvent:
    def __init__(self, type_, **kwargs):
        self.type = type_
        for k, v in kwargs.items():
            setattr(self, k, v)


class _MockBlock:
    def __init__(self, type_, **kwargs):
        self.type = type_
        for k, v in kwargs.items():
            setattr(self, k, v)


class _MockDelta:
    def __init__(self, type_, **kwargs):
        self.type = type_
        for k, v in kwargs.items():
            setattr(self, k, v)


class _MockChunk:
    def __init__(self, **kwargs):
        for k, v in kwargs.items():
            setattr(self, k, v)
        self.choices = kwargs.get("choices", [])
        self.usage = kwargs.get("usage")


class _MockChoice:
    def __init__(self, **kwargs):
        for k, v in kwargs.items():
            setattr(self, k, v)


class _MockChoiceDelta:
    def __init__(self, **kwargs):
        for k, v in kwargs.items():
            setattr(self, k, v)
        self.tool_calls = kwargs.get("tool_calls", [])
        self.content = kwargs.get("content")
        self.reasoning_content = kwargs.get("reasoning_content")


class _MockToolCallDelta:
    def __init__(self, index, id_="", name="", arguments=""):
        self.index = index
        self.id = id_
        self.function = type("func", (), {"name": name, "arguments": arguments})()


async def _aseq(items):
    for item in items:
        yield item


async def _collect(agen):
    return [e async for e in agen]


class TestIterStreamAnthropic:
    async def test_text_delta(self) -> None:
        events = [
            _MockEvent("message_start", message=_MockMsg(
                usage=_MockUsage(input_tokens=5, output_tokens=0))),
            _MockEvent("content_block_start", content_block=_MockBlock("text"), index=0),
            _MockEvent("content_block_delta", delta=_MockDelta("text_delta", text="Hello")),
            _MockEvent("content_block_delta", delta=_MockDelta("text_delta", text=" World")),
            _MockEvent("content_block_stop", index=0),
            _MockEvent("message_delta", delta=_MockBlock("", stop_reason="end_turn"),
                       usage=_MockUsage(output_tokens=15)),
            _MockEvent("message_stop"),
        ]
        result = await _collect(iter_stream_anthropic(_aseq(events), 10))
        assert isinstance(result[0], Usage) and result[0].input_tokens == 5
        assert isinstance(result[1], TextDelta) and result[1].text == "Hello"
        assert isinstance(result[2], TextDelta) and result[2].text == " World"
        assert isinstance(result[-1], Done) and result[-1].stop_reason == "end_turn"

    async def test_thinking_delta(self) -> None:
        events = [
            _MockEvent("content_block_start", content_block=_MockBlock("thinking"), index=0),
            _MockEvent("content_block_delta",
                       delta=_MockDelta("thinking_delta", thinking="thinking...")),
            _MockEvent("content_block_stop", index=0),
            _MockEvent("message_delta", delta=_MockBlock("", stop_reason="end_turn"),
                       usage=None),
            _MockEvent("message_stop"),
        ]
        result = await _collect(iter_stream_anthropic(_aseq(events), 10))
        assert isinstance(result[0], ThinkingDelta) and result[0].text == "thinking..."

    async def test_tool_call(self) -> None:
        events = [
            _MockEvent("content_block_start",
                       content_block=_MockBlock("tool_use", id="tu1", name="read_file"),
                       index=0),
            _MockEvent("content_block_delta",
                       delta=_MockDelta("input_json_delta", partial_json='{"path":')),
            _MockEvent("content_block_delta",
                       delta=_MockDelta("input_json_delta", partial_json='"test.py"}')),
            _MockEvent("content_block_stop", index=0),
            _MockEvent("message_delta", delta=_MockBlock("", stop_reason="tool_use"), usage=None),
            _MockEvent("message_stop"),
        ]
        result = await _collect(iter_stream_anthropic(_aseq(events), 10))
        tcs = [e for e in result if isinstance(e, ToolCall)]
        assert len(tcs) == 1 and tcs[0].name == "read_file"
        assert tcs[0].arguments == {"path": "test.py"}

    async def test_timeout_raises(self) -> None:
        import asyncio

        class _SlowStream:
            def __aiter__(self):
                return self
            async def __anext__(self):
                raise asyncio.TimeoutError

        with pytest.raises(ProviderError):
            await _collect(iter_stream_anthropic(_SlowStream(), 0.001))

    async def test_api_error(self) -> None:
        import anthropic

        class _FakeStream:
            def __aiter__(self):
                return self
            async def __anext__(self):
                raise anthropic.APIError("API failed", request=None, body=None)

        with pytest.raises(ProviderError):
            await _collect(iter_stream_anthropic(_FakeStream(), 10))

    async def test_default_stop_reason(self) -> None:
        result = await _collect(iter_stream_anthropic(
            _aseq([_MockEvent("message_start", message=_MockMsg(usage=None)),
                   _MockEvent("message_stop")]), 10))
        assert isinstance(result[-1], Done) and result[-1].stop_reason == "stop"

    async def test_json_roundtrip(self) -> None:
        events = [
            _MockEvent("content_block_start",
                       content_block=_MockBlock("tool_use", id="tu1", name="test"),
                       index=0),
            _MockEvent("content_block_delta",
                       delta=_MockDelta("input_json_delta", partial_json='{"path": "x"}')),
            _MockEvent("content_block_stop", index=0),
            _MockEvent("message_delta", delta=_MockBlock("", stop_reason="tool_use"), usage=None),
            _MockEvent("message_stop"),
        ]
        result = await _collect(iter_stream_anthropic(_aseq(events), 10))
        tcs = [e for e in result if isinstance(e, ToolCall)]
        assert tcs[0].arguments == {"path": "x"}

    async def test_unrepairable_json(self) -> None:
        events = [
            _MockEvent("content_block_start",
                       content_block=_MockBlock("tool_use", id="tu1", name="test"),
                       index=0),
            _MockEvent("content_block_delta",
                       delta=_MockDelta("input_json_delta", partial_json="<<<corrupted>>>")),
            _MockEvent("content_block_stop", index=0),
            _MockEvent("message_delta", delta=_MockBlock("", stop_reason="tool_use"), usage=None),
            _MockEvent("message_stop"),
        ]
        result = await _collect(iter_stream_anthropic(_aseq(events), 10))
        tcs = [e for e in result if isinstance(e, ToolCall)]
        assert "_error" in tcs[0].arguments

    async def test_empty_arguments(self) -> None:
        events = [
            _MockEvent("content_block_start",
                       content_block=_MockBlock("tool_use", id="tu1", name="test"), index=0),
            _MockEvent("content_block_stop", index=0),
            _MockEvent("message_delta", delta=_MockBlock("", stop_reason="tool_use"), usage=None),
            _MockEvent("message_stop"),
        ]
        result = await _collect(iter_stream_anthropic(_aseq(events), 10))
        tcs = [e for e in result if isinstance(e, ToolCall)]
        assert tcs[0].arguments == {}


class TestIterNonStreamAnthropic:
    async def test_text_and_usage(self) -> None:
        class _Block:
            type = "text"
            text = "Hello"

        class _Response:
            usage = _MockUsage(input_tokens=5, output_tokens=10)
            content = [_Block()]
            stop_reason = "end_turn"

        result = await _collect(iter_non_stream_anthropic(_Response()))
        assert isinstance(result[0], Usage)
        assert isinstance(result[1], TextDelta)
        assert isinstance(result[-1], Done)

    async def test_thinking_block(self) -> None:
        class _Block:
            type = "thinking"
            thinking = "think..."

        class _Response:
            usage = _MockUsage()
            content = [_Block()]
            stop_reason = "end_turn"

        result = await _collect(iter_non_stream_anthropic(_Response()))
        assert isinstance(result[1], ThinkingDelta)

    async def test_tool_use(self) -> None:
        class _Block:
            type = "tool_use"
            id = "tu1"
            name = "read_file"
            input = {"path": "x.py"}

        class _Response:
            usage = _MockUsage()
            content = [_Block()]
            stop_reason = "tool_use"

        result = await _collect(iter_non_stream_anthropic(_Response()))
        tcs = [e for e in result if isinstance(e, ToolCall)]
        assert len(tcs) == 1 and tcs[0].arguments == {"path": "x.py"}

    async def test_tool_use_input_repair(self) -> None:
        class _Block:
            type = "tool_use"
            id = "tu1"
            name = "test"
            input = None

        class _Response:
            usage = _MockUsage()
            content = [_Block()]
            stop_reason = "tool_use"

        result = await _collect(iter_non_stream_anthropic(_Response()))
        tcs = [e for e in result if isinstance(e, ToolCall)]
        assert len(tcs) == 1


class TestIterStreamOpenAI:
    async def test_text_delta(self) -> None:
        chunks = [
            _MockChunk(id="1", choices=[_MockChoice(
                delta=_MockChoiceDelta(content="Hello"), finish_reason=None)], usage=None),
            _MockChunk(id="2", choices=[_MockChoice(
                delta=_MockChoiceDelta(content=" World"), finish_reason="stop")], usage=None),
        ]
        result = await _collect(iter_stream_openai(_aseq(chunks), 10))
        assert isinstance(result[0], TextDelta) and result[0].text == "Hello"
        assert isinstance(result[-1], Done)

    async def test_empty_choices_skipped(self) -> None:
        chunks = [
            _MockChunk(id="1", choices=[], usage=None),
            _MockChunk(id="2", choices=[_MockChoice(
                delta=_MockChoiceDelta(content="done"), finish_reason="stop")], usage=None),
        ]
        result = await _collect(iter_stream_openai(_aseq(chunks), 10))
        assert len(result) == 2

    async def test_tool_call_stream(self) -> None:
        chunks = [
            _MockChunk(id="1", choices=[_MockChoice(delta=_MockChoiceDelta(tool_calls=[
                _MockToolCallDelta(0, id_="call1", name="read_file")]),
                finish_reason=None)], usage=None),
            _MockChunk(id="2", choices=[_MockChoice(delta=_MockChoiceDelta(tool_calls=[
                _MockToolCallDelta(0, arguments='{"path": "x"}')]),
                finish_reason=None)], usage=None),
            _MockChunk(id="3", choices=[_MockChoice(delta=_MockChoiceDelta(),
                                                     finish_reason="tool_calls")],
                       usage=None),
        ]
        result = await _collect(iter_stream_openai(_aseq(chunks), 10))
        tcs = [e for e in result if isinstance(e, ToolCall)]
        assert len(tcs) == 1 and tcs[0].name == "read_file"
        assert tcs[0].arguments == {"path": "x"}

    async def test_thinking_delta(self) -> None:
        chunks = [
            _MockChunk(id="1", choices=[_MockChoice(
                delta=_MockChoiceDelta(reasoning_content="think..."),
                finish_reason="stop")], usage=None),
        ]
        result = await _collect(iter_stream_openai(_aseq(chunks), 10))
        assert isinstance(result[0], ThinkingDelta)

    async def test_length_truncation(self) -> None:
        chunks = [
            _MockChunk(id="1", choices=[_MockChoice(
                delta=_MockChoiceDelta(content="partial"), finish_reason="length")],
                       usage=None),
        ]
        result = await _collect(iter_stream_openai(_aseq(chunks), 10))
        assert any("truncated" in str(e) for e in result)

    async def test_timeout_raises(self) -> None:
        import asyncio

        class _SlowStream:
            def __aiter__(self):
                return self
            async def __anext__(self):
                raise asyncio.TimeoutError

        with pytest.raises(ProviderError):
            await _collect(iter_stream_openai(_SlowStream(), 0.001))

    async def test_api_error(self) -> None:
        import openai

        class _FakeStream:
            def __aiter__(self):
                return self
            async def __anext__(self):
                raise openai.APIError("API failed", request=None, body=None)

        with pytest.raises(ProviderError):
            await _collect(iter_stream_openai(_FakeStream(), 10))

    async def test_usage_yielded(self) -> None:
        class _Usage:
            prompt_tokens = 10
            completion_tokens = 20

        chunks = [
            _MockChunk(id="1", choices=[_MockChoice(
                delta=_MockChoiceDelta(content="data"), finish_reason="stop")],
                       usage=_Usage()),
        ]
        result = await _collect(iter_stream_openai(_aseq(chunks), 10))
        usages = [e for e in result if isinstance(e, Usage)]
        assert len(usages) == 1 and usages[0].input_tokens == 10


class TestIterNonStreamOpenAI:
    async def test_text_and_usage(self) -> None:
        class _Msg:
            content = "Hello"
            reasoning_content = None
            tool_calls = None

        class _Choice:
            message = _Msg()
            finish_reason = "stop"

        class _Usage:
            prompt_tokens = 5
            completion_tokens = 10

        class _Response:
            choices = [_Choice()]
            usage = _Usage()

        result = await _collect(iter_non_stream_openai(_Response()))
        assert isinstance(result[0], Usage)
        assert isinstance(result[1], TextDelta)

    async def test_thinking(self) -> None:
        class _Msg:
            content = "result"
            reasoning_content = "thinking..."
            tool_calls = None

        class _Choice:
            message = _Msg()
            finish_reason = "stop"

        class _Usage:
            prompt_tokens = 1
            completion_tokens = 1

        class _Response:
            choices = [_Choice()]
            usage = _Usage()

        result = await _collect(iter_non_stream_openai(_Response()))
        assert isinstance(result[1], TextDelta)
        assert isinstance(result[2], ThinkingDelta)

    async def test_length_truncation(self) -> None:
        class _Msg:
            content = "partial"
            reasoning_content = None
            tool_calls = None

        class _Choice:
            message = _Msg()
            finish_reason = "length"

        class _Usage:
            prompt_tokens = 1
            completion_tokens = 1

        class _Response:
            choices = [_Choice()]
            usage = _Usage()

        result = await _collect(iter_non_stream_openai(_Response()))
        assert any("truncated" in str(e) for e in result)
