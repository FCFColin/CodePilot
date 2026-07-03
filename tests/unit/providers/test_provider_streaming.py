"""Provider tests - test provider streaming."""

from __future__ import annotations

from typing import Any

import pytest
import respx

from codepilot_foundation.exceptions import ProviderError
from codepilot.providers._impl.anthropic import AnthropicProvider
from codepilot.providers.base import (
    Done,
    Message,
    TextDelta,
    ThinkingDelta,
    ToolCall,
    Usage,
)
from codepilot.providers._impl.openai_compat import OpenAICompatProvider
from tests.unit.providers._helpers import *  # noqa: F403


class TestStreamingParse:
    """流式响应解析测试（respx mock HTTP）。"""

    @pytest.mark.parametrize(
        "chunks,checks",
        [
            pytest.param(_DS_TEXT_CHUNKS, _DS_TEXT_CHECKS, id="text_usage_done"),
            pytest.param(_DS_THINKING_CHUNKS, _DS_THINKING_CHECKS, id="thinking"),
            pytest.param(_DS_TOOL_CALL_CHUNKS, _DS_TOOL_CALL_CHECKS, id="tool_call"),
        ],
    )
    async def test_deepseek_streaming(
        self,
        chunks: list[dict[str, Any]],
        checks: list[tuple[type, dict[str, Any]]],
    ) -> None:
        """DeepSeek 流式：验证事件类型和属性（参数表驱动）。"""
        with respx.mock:
            respx.post(_DEEPSEEK_URL).mock(
                return_value=_sse_response(_openai_sse(chunks))
            )
            provider = OpenAICompatProvider(_provider_config())
            events = await _collect(provider.chat([Message(role="user", content="hi")]))
        _assert_events(events, checks)

    async def test_deepseek_non_stream(self) -> None:
        """DeepSeek 非流式：完整 JSON 响应解析。"""
        resp = {
            "id": "c1",
            "object": "chat.completion",
            "choices": [
                {
                    "index": 0,
                    "message": {"role": "assistant", "content": "完整回复"},
                    "finish_reason": "stop",
                }
            ],
            "usage": {"prompt_tokens": 8, "completion_tokens": 3, "total_tokens": 11},
        }
        with respx.mock:
            respx.post(_DEEPSEEK_URL).mock(return_value=_json_response(resp))
            provider = OpenAICompatProvider(_provider_config())
            events = await _collect(
                provider.chat([Message(role="user", content="hi")], stream=False)
            )
        assert isinstance(events[0], Usage)
        assert events[0].input_tokens == 8
        assert isinstance(events[1], TextDelta)
        assert events[1].text == "完整回复"
        assert isinstance(events[-1], Done)
        assert events[-1].stop_reason == "stop"

    @pytest.mark.parametrize(
        "events_data,checks",
        [
            pytest.param(_ANT_TEXT_EVENTS, _ANT_TEXT_CHECKS, id="text_usage_done"),
            pytest.param(_ANT_THINKING_EVENTS, _ANT_THINKING_CHECKS, id="thinking"),
            pytest.param(_ANT_TOOL_CALL_EVENTS, _ANT_TOOL_CALL_CHECKS, id="tool_call"),
        ],
    )
    async def test_anthropic_streaming(
        self,
        events_data: list[tuple[str, dict[str, Any]]],
        checks: list[tuple[type, dict[str, Any]]],
    ) -> None:
        """Anthropic 流式：验证事件类型和属性（参数表驱动）。"""
        with respx.mock:
            respx.post(_ANTHROPIC_URL).mock(
                return_value=_sse_response(_anthropic_sse(events_data))
            )
            provider = AnthropicProvider(_anthropic_config())
            events = await _collect(provider.chat([Message(role="user", content="hi")]))
        _assert_events(events, checks)

    async def test_anthropic_non_stream(self) -> None:
        """Anthropic 非流式：完整 JSON 响应解析。"""
        resp = {
            "id": "msg_1",
            "type": "message",
            "role": "assistant",
            "content": [{"type": "text", "text": "完整回复"}],
            "model": "claude-3",
            "stop_reason": "end_turn",
            "usage": {"input_tokens": 8, "output_tokens": 3},
        }
        with respx.mock:
            respx.post(_ANTHROPIC_URL).mock(return_value=_json_response(resp))
            provider = AnthropicProvider(_anthropic_config())
            events = await _collect(
                provider.chat([Message(role="user", content="hi")], stream=False)
            )
        assert isinstance(events[0], Usage)
        assert events[0].input_tokens == 8
        assert isinstance(events[1], TextDelta)
        assert events[1].text == "完整回复"
        assert isinstance(events[-1], Done)
        assert events[-1].stop_reason == "end_turn"


# ============================================================================
# TestErrorHandling
# ============================================================================


class TestStreamingStallProtection:
    """覆盖流式响应 stall 保护（TimeoutError → ProviderError）。"""

    async def test_openai_streaming_stall_raises_provider_error(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """OpenAI 流式响应 stall 触发 TimeoutError → ProviderError（覆盖 224-228）。"""
        config = _provider_config()
        config.request_timeout = 0.05
        provider = OpenAICompatProvider(config)

        async def _mock_create_completion(**kwargs: Any) -> Any:
            return _SlowStreamResponse(delay=1.0)

        monkeypatch.setattr(provider, "_create_completion", _mock_create_completion)

        with pytest.raises(ProviderError, match="stall"):
            await _collect(provider.chat([Message(role="user", content="hi")]))

    async def test_anthropic_streaming_stall_raises_provider_error(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Anthropic 流式 stall 触发 TimeoutError → ProviderError。"""
        config = _anthropic_config()
        config.request_timeout = 0.05
        provider = AnthropicProvider(config)

        async def _mock_create_message(**kwargs: Any) -> Any:
            return _SlowAnthropicStreamResponse(delay=1.0)

        monkeypatch.setattr(provider, "_create_message", _mock_create_message)

        with pytest.raises(ProviderError, match="stall"):
            await _collect(provider.chat([Message(role="user", content="hi")]))


# ============================================================================
# TestToolCallJsonRepair：工具调用 JSON 修复测试
# ============================================================================


class TestOpenAIStreamingEdgeCases:
    """覆盖 OpenAI 流式解析边界用例（lines 224-226, 235, 245-251, 307-312）。"""

    async def test_chunk_with_usage_no_choices(self) -> None:
        """chunk 仅含 usage 无 choices → 仅发出 Usage（覆盖 235-237 continue）。"""
        chunks = [
            {
                "id": "c1",
                "object": "chat.completion.chunk",
                "choices": [],
                "usage": {
                    "prompt_tokens": 10,
                    "completion_tokens": 5,
                    "total_tokens": 15,
                },
            },
            {
                "id": "c1",
                "object": "chat.completion.chunk",
                "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
            },
        ]
        with respx.mock:
            respx.post(_DEEPSEEK_URL).mock(
                return_value=_sse_response(_openai_sse(chunks))
            )
            provider = OpenAICompatProvider(_provider_config())
            events = await _collect(provider.chat([Message(role="user", content="hi")]))
        usage_events = [e for e in events if isinstance(e, Usage)]
        assert len(usage_events) == 1
        assert usage_events[0].input_tokens == 10
        assert isinstance(events[-1], Done)

    async def test_reasoning_content_delta(self) -> None:
        """delta.reasoning_content → ThinkingDelta（覆盖 245-251）。"""
        chunks = [
            {
                "id": "c1",
                "object": "chat.completion.chunk",
                "choices": [
                    {
                        "index": 0,
                        "delta": {"reasoning_content": "推理中..."},
                        "finish_reason": None,
                    }
                ],
            },
            {
                "id": "c1",
                "object": "chat.completion.chunk",
                "choices": [
                    {"index": 0, "delta": {"content": "答案"}, "finish_reason": "stop"}
                ],
            },
        ]
        with respx.mock:
            respx.post(_DEEPSEEK_URL).mock(
                return_value=_sse_response(_openai_sse(chunks))
            )
            provider = OpenAICompatProvider(_provider_config())
            events = await _collect(provider.chat([Message(role="user", content="hi")]))
        thinking_events = [e for e in events if isinstance(e, ThinkingDelta)]
        assert len(thinking_events) == 1
        assert thinking_events[0].text == "推理中..."
        text_events = [e for e in events if isinstance(e, TextDelta)]
        assert len(text_events) == 1
        assert text_events[0].text == "答案"

    async def test_finish_reason_length_truncation_streaming(self) -> None:
        """finish_reason=length → 截断提示 + Done（覆盖 307-312）。"""
        chunks = [
            {
                "id": "c1",
                "object": "chat.completion.chunk",
                "choices": [
                    {
                        "index": 0,
                        "delta": {"content": "部分"},
                        "finish_reason": None,
                    }
                ],
            },
            {
                "id": "c1",
                "object": "chat.completion.chunk",
                "choices": [{"index": 0, "delta": {}, "finish_reason": "length"}],
            },
        ]
        with respx.mock:
            respx.post(_DEEPSEEK_URL).mock(
                return_value=_sse_response(_openai_sse(chunks))
            )
            provider = OpenAICompatProvider(_provider_config())
            events = await _collect(provider.chat([Message(role="user", content="hi")]))
        text_deltas = [e for e in events if isinstance(e, TextDelta)]
        assert len(text_deltas) == 2
        assert text_deltas[0].text == "部分"
        assert "truncated" in text_deltas[1].text
        done_events = [e for e in events if isinstance(e, Done)]
        assert done_events[0].stop_reason == "length"

    async def test_tool_call_no_id_uses_index(self) -> None:
        """tool_call 无 id 时按 index 累积（覆盖 255-256）。"""
        chunks = [
            {
                "id": "c1",
                "object": "chat.completion.chunk",
                "choices": [
                    {
                        "index": 0,
                        "delta": {
                            "tool_calls": [
                                {
                                    "index": 0,
                                    "function": {
                                        "name": "test",
                                        "arguments": '{"a": 1}',
                                    },
                                }
                            ]
                        },
                        "finish_reason": None,
                    }
                ],
            },
            {
                "id": "c1",
                "object": "chat.completion.chunk",
                "choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}],
            },
        ]
        with respx.mock:
            respx.post(_DEEPSEEK_URL).mock(
                return_value=_sse_response(_openai_sse(chunks))
            )
            provider = OpenAICompatProvider(_provider_config())
            events = await _collect(provider.chat([Message(role="user", content="hi")]))
        tool_calls = [e for e in events if isinstance(e, ToolCall)]
        assert len(tool_calls) == 1
        assert tool_calls[0].name == "test"
        assert tool_calls[0].arguments == {"a": 1}

    async def test_empty_tool_call_arguments(self) -> None:
        """tool_call 空参数 → 空 dict（覆盖 300-301）。"""
        chunks = [
            {
                "id": "c1",
                "object": "chat.completion.chunk",
                "choices": [
                    {
                        "index": 0,
                        "delta": {
                            "tool_calls": [
                                {
                                    "index": 0,
                                    "id": "call_1",
                                    "type": "function",
                                    "function": {"name": "noop", "arguments": ""},
                                }
                            ]
                        },
                        "finish_reason": None,
                    }
                ],
            },
            {
                "id": "c1",
                "object": "chat.completion.chunk",
                "choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}],
            },
        ]
        with respx.mock:
            respx.post(_DEEPSEEK_URL).mock(
                return_value=_sse_response(_openai_sse(chunks))
            )
            provider = OpenAICompatProvider(_provider_config())
            events = await _collect(provider.chat([Message(role="user", content="hi")]))
        tool_calls = [e for e in events if isinstance(e, ToolCall)]
        assert len(tool_calls) == 1
        assert tool_calls[0].arguments == {}


class TestAnthropicStreamingEvents:
    """覆盖 Anthropic 流式事件处理（thinking delta, tool_use, message_stop）。"""

    async def test_thinking_delta_event(self) -> None:
        """Anthropic thinking_delta 事件 → ThinkingDelta（覆盖 233-234）。"""
        events_data = [
            (
                "message_start",
                {
                    "type": "message_start",
                    "message": {
                        "id": "msg_1",
                        "type": "message",
                        "role": "assistant",
                        "content": [],
                        "model": "claude-3",
                        "stop_reason": None,
                        "usage": {"input_tokens": 5, "output_tokens": 0},
                    },
                },
            ),
            (
                "content_block_start",
                {
                    "type": "content_block_start",
                    "index": 0,
                    "content_block": {"type": "thinking", "thinking": ""},
                },
            ),
            (
                "content_block_delta",
                {
                    "type": "content_block_delta",
                    "index": 0,
                    "delta": {"type": "thinking_delta", "thinking": "深度思考中..."},
                },
            ),
            (
                "content_block_delta",
                {
                    "type": "content_block_delta",
                    "index": 0,
                    "delta": {"type": "thinking_delta", "thinking": "继续思考"},
                },
            ),
            ("content_block_stop", {"type": "content_block_stop", "index": 0}),
            (
                "message_delta",
                {
                    "type": "message_delta",
                    "delta": {"stop_reason": "end_turn"},
                    "usage": {"output_tokens": 10},
                },
            ),
            ("message_stop", {"type": "message_stop"}),
        ]
        with respx.mock:
            respx.post(_ANTHROPIC_URL).mock(
                return_value=_sse_response(_anthropic_sse(events_data))
            )
            provider = AnthropicProvider(_anthropic_config())
            events = await _collect(
                provider.chat([Message(role="user", content="思考")])
            )
        thinking_deltas = [e for e in events if isinstance(e, ThinkingDelta)]
        assert len(thinking_deltas) == 2
        assert thinking_deltas[0].text == "深度思考中..."
        assert thinking_deltas[1].text == "继续思考"

    async def test_message_stop_event(self) -> None:
        """Anthropic message_stop 事件 → Done（覆盖 296-297）。"""
        events_data = [
            (
                "message_start",
                {
                    "type": "message_start",
                    "message": {
                        "id": "msg_1",
                        "type": "message",
                        "role": "assistant",
                        "content": [],
                        "model": "claude-3",
                        "stop_reason": None,
                        "usage": {"input_tokens": 5, "output_tokens": 0},
                    },
                },
            ),
            (
                "message_delta",
                {
                    "type": "message_delta",
                    "delta": {"stop_reason": "end_turn"},
                    "usage": {"output_tokens": 3},
                },
            ),
            ("message_stop", {"type": "message_stop"}),
        ]
        with respx.mock:
            respx.post(_ANTHROPIC_URL).mock(
                return_value=_sse_response(_anthropic_sse(events_data))
            )
            provider = AnthropicProvider(_anthropic_config())
            events = await _collect(provider.chat([Message(role="user", content="hi")]))
        done_events = [e for e in events if isinstance(e, Done)]
        assert len(done_events) == 1
        assert done_events[0].stop_reason == "end_turn"

    async def test_message_stop_default_stop_reason(self) -> None:
        """message_stop 无 stop_reason 时默认为 'stop'（覆盖 297）。"""
        events_data = [
            (
                "message_start",
                {
                    "type": "message_start",
                    "message": {
                        "id": "msg_1",
                        "type": "message",
                        "role": "assistant",
                        "content": [],
                        "model": "claude-3",
                        "stop_reason": None,
                        "usage": {"input_tokens": 5, "output_tokens": 0},
                    },
                },
            ),
            ("message_stop", {"type": "message_stop"}),
        ]
        with respx.mock:
            respx.post(_ANTHROPIC_URL).mock(
                return_value=_sse_response(_anthropic_sse(events_data))
            )
            provider = AnthropicProvider(_anthropic_config())
            events = await _collect(provider.chat([Message(role="user", content="hi")]))
        done_events = [e for e in events if isinstance(e, Done)]
        assert len(done_events) == 1
        assert done_events[0].stop_reason == "stop"

    async def test_message_delta_usage(self) -> None:
        """message_delta 携带 output_tokens → Usage（覆盖 290-294）。"""
        events_data = [
            (
                "message_start",
                {
                    "type": "message_start",
                    "message": {
                        "id": "msg_1",
                        "type": "message",
                        "role": "assistant",
                        "content": [],
                        "model": "claude-3",
                        "stop_reason": None,
                        "usage": {"input_tokens": 10, "output_tokens": 0},
                    },
                },
            ),
            (
                "message_delta",
                {
                    "type": "message_delta",
                    "delta": {"stop_reason": "end_turn"},
                    "usage": {"output_tokens": 42},
                },
            ),
            ("message_stop", {"type": "message_stop"}),
        ]
        with respx.mock:
            respx.post(_ANTHROPIC_URL).mock(
                return_value=_sse_response(_anthropic_sse(events_data))
            )
            provider = AnthropicProvider(_anthropic_config())
            events = await _collect(provider.chat([Message(role="user", content="hi")]))
        usage_events = [e for e in events if isinstance(e, Usage)]
        # message_start 的 usage + message_delta 的 usage
        assert len(usage_events) == 2
        assert usage_events[0].input_tokens == 10
        assert usage_events[1].output_tokens == 42

    async def test_tool_use_event_parsing(self) -> None:
        """Anthropic tool_use 事件完整解析（覆盖 220-281）。"""
        events_data = [
            (
                "message_start",
                {
                    "type": "message_start",
                    "message": {
                        "id": "msg_1",
                        "type": "message",
                        "role": "assistant",
                        "content": [],
                        "model": "claude-3",
                        "stop_reason": None,
                        "usage": {"input_tokens": 5, "output_tokens": 0},
                    },
                },
            ),
            (
                "content_block_start",
                {
                    "type": "content_block_start",
                    "index": 0,
                    "content_block": {
                        "type": "tool_use",
                        "id": "toolu_1",
                        "name": "search",
                        "input": {},
                    },
                },
            ),
            (
                "content_block_delta",
                {
                    "type": "content_block_delta",
                    "index": 0,
                    "delta": {"type": "input_json_delta", "partial_json": '{"q": '},
                },
            ),
            (
                "content_block_delta",
                {
                    "type": "content_block_delta",
                    "index": 0,
                    "delta": {"type": "input_json_delta", "partial_json": '"test"}'},
                },
            ),
            ("content_block_stop", {"type": "content_block_stop", "index": 0}),
            (
                "message_delta",
                {
                    "type": "message_delta",
                    "delta": {"stop_reason": "tool_use"},
                    "usage": {"output_tokens": 8},
                },
            ),
            ("message_stop", {"type": "message_stop"}),
        ]
        with respx.mock:
            respx.post(_ANTHROPIC_URL).mock(
                return_value=_sse_response(_anthropic_sse(events_data))
            )
            provider = AnthropicProvider(_anthropic_config())
            events = await _collect(
                provider.chat([Message(role="user", content="搜索")])
            )
        tool_calls = [e for e in events if isinstance(e, ToolCall)]
        assert len(tool_calls) == 1
        assert tool_calls[0].id == "toolu_1"
        assert tool_calls[0].name == "search"
        assert tool_calls[0].arguments == {"q": "test"}

    async def test_multiple_tool_use_blocks(self) -> None:
        """Anthropic 多个 tool_use 块按 index 分别解析。"""
        events_data = [
            (
                "message_start",
                {
                    "type": "message_start",
                    "message": {
                        "id": "msg_1",
                        "type": "message",
                        "role": "assistant",
                        "content": [],
                        "model": "claude-3",
                        "stop_reason": None,
                        "usage": {"input_tokens": 5, "output_tokens": 0},
                    },
                },
            ),
            # 第一个 tool_use 块
            (
                "content_block_start",
                {
                    "type": "content_block_start",
                    "index": 0,
                    "content_block": {
                        "type": "tool_use",
                        "id": "toolu_1",
                        "name": "search",
                        "input": {},
                    },
                },
            ),
            (
                "content_block_delta",
                {
                    "type": "content_block_delta",
                    "index": 0,
                    "delta": {"type": "input_json_delta", "partial_json": '{"q": "a"}'},
                },
            ),
            ("content_block_stop", {"type": "content_block_stop", "index": 0}),
            # 第二个 tool_use 块
            (
                "content_block_start",
                {
                    "type": "content_block_start",
                    "index": 1,
                    "content_block": {
                        "type": "tool_use",
                        "id": "toolu_2",
                        "name": "run",
                        "input": {},
                    },
                },
            ),
            (
                "content_block_delta",
                {
                    "type": "content_block_delta",
                    "index": 1,
                    "delta": {
                        "type": "input_json_delta",
                        "partial_json": '{"cmd": "ls"}',
                    },
                },
            ),
            ("content_block_stop", {"type": "content_block_stop", "index": 1}),
            (
                "message_delta",
                {
                    "type": "message_delta",
                    "delta": {"stop_reason": "tool_use"},
                    "usage": {"output_tokens": 15},
                },
            ),
            ("message_stop", {"type": "message_stop"}),
        ]
        with respx.mock:
            respx.post(_ANTHROPIC_URL).mock(
                return_value=_sse_response(_anthropic_sse(events_data))
            )
            provider = AnthropicProvider(_anthropic_config())
            events = await _collect(
                provider.chat([Message(role="user", content="两个工具")])
            )
        tool_calls = [e for e in events if isinstance(e, ToolCall)]
        assert len(tool_calls) == 2
        assert tool_calls[0].id == "toolu_1"
        assert tool_calls[0].name == "search"
        assert tool_calls[0].arguments == {"q": "a"}
        assert tool_calls[1].id == "toolu_2"
        assert tool_calls[1].name == "run"
        assert tool_calls[1].arguments == {"cmd": "ls"}

    async def test_empty_tool_use_arguments(self) -> None:
        """Anthropic tool_use 空参数 → 空 dict（覆盖 275-276）。"""
        events_data = [
            (
                "message_start",
                {
                    "type": "message_start",
                    "message": {
                        "id": "msg_1",
                        "type": "message",
                        "role": "assistant",
                        "content": [],
                        "model": "claude-3",
                        "stop_reason": None,
                        "usage": {"input_tokens": 5, "output_tokens": 0},
                    },
                },
            ),
            (
                "content_block_start",
                {
                    "type": "content_block_start",
                    "index": 0,
                    "content_block": {
                        "type": "tool_use",
                        "id": "toolu_1",
                        "name": "noop",
                        "input": {},
                    },
                },
            ),
            ("content_block_stop", {"type": "content_block_stop", "index": 0}),
            (
                "message_delta",
                {
                    "type": "message_delta",
                    "delta": {"stop_reason": "tool_use"},
                    "usage": {"output_tokens": 3},
                },
            ),
            ("message_stop", {"type": "message_stop"}),
        ]
        with respx.mock:
            respx.post(_ANTHROPIC_URL).mock(
                return_value=_sse_response(_anthropic_sse(events_data))
            )
            provider = AnthropicProvider(_anthropic_config())
            events = await _collect(
                provider.chat([Message(role="user", content="空参数")])
            )
        tool_calls = [e for e in events if isinstance(e, ToolCall)]
        assert len(tool_calls) == 1
        assert tool_calls[0].arguments == {}


# ============================================================================
# TestAnthropicNonStreamBlocks：Anthropic 非流式 content blocks 测试
# ============================================================================
