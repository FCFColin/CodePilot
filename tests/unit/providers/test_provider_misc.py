"""Provider tests - test provider misc."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
import respx

from codepilot.config import ThinkingConfig
from codepilot.providers._impl.anthropic import AnthropicProvider
from codepilot.providers.base import (
    Done,
    Message,
    TextDelta,
    ToolCall,
)
from codepilot.providers._impl.openai_compat import OpenAICompatProvider
from tests.unit.providers._helpers import *  # noqa: F403


class TestLoopDetector:
    """LoopDetector 循环检测器测试。"""

    def test_no_loop_with_few_calls(self) -> None:
        """调用次数不足时不检测到循环。"""
        from codepilot.agent.loop import LoopDetector

        detector = LoopDetector()
        assert detector.record_call("read_file", {"path": "a.py"}) is False
        assert detector.record_call("read_file", {"path": "b.py"}) is False

    def test_detect_loop_with_repeated_calls(self) -> None:
        """连续 3 次相同调用检测到循环。"""
        from codepilot.agent.loop import LoopDetector

        detector = LoopDetector()
        args = {"path": "same.py", "content": "hello"}
        assert detector.record_call("edit_file", args) is False
        assert detector.record_call("edit_file", args) is False
        assert detector.record_call("edit_file", args) is True

    def test_no_loop_with_different_args(self) -> None:
        """相同工具但不同参数不触发循环。"""
        from codepilot.agent.loop import LoopDetector

        detector = LoopDetector()
        assert detector.record_call("read_file", {"path": "a.py"}) is False
        assert detector.record_call("read_file", {"path": "b.py"}) is False
        assert detector.record_call("read_file", {"path": "c.py"}) is False

    def test_reset_clears_state(self) -> None:
        """reset 后重新开始检测。"""
        from codepilot.agent.loop import LoopDetector

        detector = LoopDetector()
        args = {"path": "same.py"}
        detector.record_call("read_file", args)
        detector.record_call("read_file", args)
        detector.reset()
        # 重置后不应检测到循环
        assert detector.record_call("read_file", args) is False


# ============================================================================
# TestJsonRepair：JSON 修复测试
# ============================================================================


class TestJsonRepair:
    """repair_json 函数测试。"""

    @pytest.mark.parametrize(
        "input_json,expected",
        [
            ('{"key": "value",}', {"key": "value"}),
            ('["a", "b",]', ["a", "b"]),
            ('{"key": "value"', {"key": "value"}),
            ('["a", "b"', ["a", "b"]),
            ('{"key": ["a",], "b": 1,', {"key": ["a"], "b": 1}),
        ],
        ids=[
            "trailing_comma_object",
            "trailing_comma_array",
            "unclosed_braces",
            "unclosed_brackets",
            "multiple_issues",
        ],
    )
    def test_repair_json(self, input_json: str, expected: Any) -> None:
        """修复各种 JSON 问题：尾随逗号、未闭合括号等。"""
        from codepilot.providers.base import repair_json

        result = repair_json(input_json)
        assert json.loads(result) == expected

    def test_repair_json_consistency(self) -> None:
        """相同输入多次调用 repair_json 结果一致。"""
        from codepilot.providers.base import repair_json

        test_input = '{"key": "value",'
        result1 = repair_json(test_input)
        result2 = repair_json(test_input)
        assert result1 == result2


# ============================================================================
# TestAnthropicSpecialHandling：Anthropic 特殊处理测试
# ============================================================================


class TestToolCallJsonRepair:
    """覆盖工具调用参数 JSON 修复逻辑（lines 280-299, 338-361）。"""

    async def test_openai_streaming_tool_call_trailing_comma_repaired(
        self, tmp_path: Path
    ) -> None:
        """OpenAI 流式 tool_call 参数含尾随逗号，repair_json 修复。"""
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
                                    "function": {
                                        "name": "edit_file",
                                        "arguments": "",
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
                "choices": [
                    {
                        "index": 0,
                        "delta": {
                            "tool_calls": [
                                {
                                    "index": 0,
                                    "function": {
                                        "arguments": '{"path": "a.py", "content": "hi",}',  # noqa: E501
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
            events = await _collect(
                provider.chat([Message(role="user", content="编辑文件")])
            )
        tool_calls = [e for e in events if isinstance(e, ToolCall)]
        assert len(tool_calls) == 1
        # 尾随逗号被修复
        assert tool_calls[0].arguments == {"path": "a.py", "content": "hi"}

    async def test_openai_streaming_tool_call_invalid_json_handled(
        self, tmp_path: Path
    ) -> None:
        """OpenAI 流式 tool_call 参数完全无效，降级为 _error dict（覆盖 291-299）。"""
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
                                    "function": {
                                        "name": "bad_tool",
                                        "arguments": "",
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
                "choices": [
                    {
                        "index": 0,
                        "delta": {
                            "tool_calls": [
                                {
                                    "index": 0,
                                    "function": {
                                        "arguments": "<<<completely invalid json>>>",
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
            events = await _collect(
                provider.chat([Message(role="user", content="bad json")])
            )
        tool_calls = [e for e in events if isinstance(e, ToolCall)]
        assert len(tool_calls) == 1
        # 无效 JSON 降级为 _error dict
        assert "_error" in tool_calls[0].arguments
        assert "_raw" in tool_calls[0].arguments

    async def test_openai_non_stream_tool_call_trailing_comma_repaired(
        self, tmp_path: Path
    ) -> None:
        """OpenAI 非流式 tool_call 参数含尾随逗号，repair_json 修复（覆盖 338-361）。"""
        resp = {
            "id": "c1",
            "object": "chat.completion",
            "choices": [
                {
                    "index": 0,
                    "message": {
                        "role": "assistant",
                        "content": "",
                        "tool_calls": [
                            {
                                "id": "call_1",
                                "type": "function",
                                "function": {
                                    "name": "edit_file",
                                    "arguments": '{"path": "a.py", "content": "hi",}',
                                },
                            }
                        ],
                    },
                    "finish_reason": "tool_calls",
                }
            ],
            "usage": {"prompt_tokens": 5, "completion_tokens": 3, "total_tokens": 8},
        }
        with respx.mock:
            respx.post(_DEEPSEEK_URL).mock(return_value=_json_response(resp))
            provider = OpenAICompatProvider(_provider_config())
            events = await _collect(
                provider.chat([Message(role="user", content="编辑")], stream=False)
            )
        tool_calls = [e for e in events if isinstance(e, ToolCall)]
        assert len(tool_calls) == 1
        assert tool_calls[0].arguments == {"path": "a.py", "content": "hi"}

    async def test_openai_non_stream_tool_call_invalid_json_handled(
        self, tmp_path: Path
    ) -> None:
        """OpenAI 非流式 tool_call 参数完全无效，降级为 _error dict（覆盖 352-360）。"""
        resp = {
            "id": "c1",
            "object": "chat.completion",
            "choices": [
                {
                    "index": 0,
                    "message": {
                        "role": "assistant",
                        "content": "",
                        "tool_calls": [
                            {
                                "id": "call_1",
                                "type": "function",
                                "function": {
                                    "name": "bad_tool",
                                    "arguments": "<<<invalid>>>",
                                },
                            }
                        ],
                    },
                    "finish_reason": "tool_calls",
                }
            ],
            "usage": {"prompt_tokens": 5, "completion_tokens": 3, "total_tokens": 8},
        }
        with respx.mock:
            respx.post(_DEEPSEEK_URL).mock(return_value=_json_response(resp))
            provider = OpenAICompatProvider(_provider_config())
            events = await _collect(
                provider.chat([Message(role="user", content="bad")], stream=False)
            )
        tool_calls = [e for e in events if isinstance(e, ToolCall)]
        assert len(tool_calls) == 1
        assert "_error" in tool_calls[0].arguments

    async def test_anthropic_streaming_tool_call_trailing_comma_repaired(
        self, tmp_path: Path
    ) -> None:
        """Anthropic 流式 tool_call 参数含尾随逗号，repair_json 修复。"""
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
                        "name": "edit_file",
                        "input": {},
                    },
                },
            ),
            (
                "content_block_delta",
                {
                    "type": "content_block_delta",
                    "index": 0,
                    "delta": {
                        "type": "input_json_delta",
                        "partial_json": '{"path": "a.py", "content": "hi",}',
                    },
                },
            ),
            ("content_block_stop", {"type": "content_block_stop", "index": 0}),
            (
                "message_delta",
                {
                    "type": "message_delta",
                    "delta": {"stop_reason": "tool_use"},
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
                provider.chat([Message(role="user", content="编辑")])
            )
        tool_calls = [e for e in events if isinstance(e, ToolCall)]
        assert len(tool_calls) == 1
        assert tool_calls[0].arguments == {"path": "a.py", "content": "hi"}

    async def test_anthropic_streaming_tool_call_invalid_json_handled(
        self, tmp_path: Path
    ) -> None:
        """Anthropic 流式 tool_call 参数完全无效，降级为 _error dict。"""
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
                        "name": "bad_tool",
                        "input": {},
                    },
                },
            ),
            (
                "content_block_delta",
                {
                    "type": "content_block_delta",
                    "index": 0,
                    "delta": {
                        "type": "input_json_delta",
                        "partial_json": "<<<completely invalid>>>",
                    },
                },
            ),
            ("content_block_stop", {"type": "content_block_stop", "index": 0}),
            (
                "message_delta",
                {
                    "type": "message_delta",
                    "delta": {"stop_reason": "tool_use"},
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
                provider.chat([Message(role="user", content="bad")])
            )
        tool_calls = [e for e in events if isinstance(e, ToolCall)]
        assert len(tool_calls) == 1
        assert "_error" in tool_calls[0].arguments


class _MockAnthropicStreamResponse:
    """模拟 Anthropic 流式响应异步迭代器。

    接收事件列表（可为空），按顺序 yield。每个事件应有 `.type` 属性
    以匹配 Anthropic SDK 的 event 对象接口。
    """

    def __init__(self, events: list[Any] | None = None) -> None:
        self._events = list(events) if events else []

    def __aiter__(self) -> _MockAnthropicStreamResponse:
        return self

    async def __anext__(self) -> Any:
        if not self._events:
            raise StopAsyncIteration
        return self._events.pop(0)


# ============================================================================
# TestConfigEdgeCases：配置边界用例
# ============================================================================


class TestFinishReasonLength:
    """finish_reason='length' 截断提示测试。"""

    async def test_openai_streaming_length_truncation(self) -> None:
        """OpenAI 流式响应 finish_reason=length 时添加截断提示。"""
        chunks = [
            {
                "id": "c1",
                "object": "chat.completion.chunk",
                "choices": [
                    {
                        "index": 0,
                        "delta": {"content": "部分回复"},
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
        # 应有 TextDelta(部分回复) + TextDelta(截断提示) + Done
        text_deltas = [e for e in events if isinstance(e, TextDelta)]
        assert len(text_deltas) == 2
        assert text_deltas[0].text == "部分回复"
        assert "truncated" in text_deltas[1].text
        done_events = [e for e in events if isinstance(e, Done)]
        assert len(done_events) == 1
        assert done_events[0].stop_reason == "length"

    async def test_openai_non_stream_length_truncation(self) -> None:
        """OpenAI 非流式响应 finish_reason=length 时添加截断提示。"""
        resp = {
            "id": "c1",
            "object": "chat.completion",
            "choices": [
                {
                    "index": 0,
                    "message": {"role": "assistant", "content": "部分回复"},
                    "finish_reason": "length",
                }
            ],
            "usage": {"prompt_tokens": 5, "completion_tokens": 3, "total_tokens": 8},
        }
        with respx.mock:
            respx.post(_DEEPSEEK_URL).mock(return_value=_json_response(resp))
            provider = OpenAICompatProvider(_provider_config())
            events = await _collect(
                provider.chat([Message(role="user", content="hi")], stream=False)
            )
        text_deltas = [e for e in events if isinstance(e, TextDelta)]
        assert len(text_deltas) == 2
        assert text_deltas[0].text == "部分回复"
        assert "truncated" in text_deltas[1].text
        done_events = [e for e in events if isinstance(e, Done)]
        assert done_events[0].stop_reason == "length"


# ============================================================================
# TestRetryBehavior：tenacity 重试行为测试
# ============================================================================


class TestConfigEdgeCases:
    """覆盖配置边界用例（lines 111, 126, 135, 117, 122）。"""

    async def test_openai_system_prompt_added_to_messages(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """system_prompt 非空时添加为 system 消息（覆盖 line 111）。"""
        provider = OpenAICompatProvider(_provider_config())
        captured_kwargs: dict[str, Any] = {}

        async def _mock_create(**kwargs: Any) -> Any:
            captured_kwargs.update(kwargs)
            return _mock_stream_response(
                [
                    {
                        "id": "c1",
                        "object": "chat.completion.chunk",
                        "choices": [
                            {
                                "index": 0,
                                "delta": {"content": "OK"},
                                "finish_reason": None,
                            }
                        ],
                    },
                    {
                        "id": "c1",
                        "object": "chat.completion.chunk",
                        "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
                    },
                ]
            )

        monkeypatch.setattr(provider, "_create_completion", _mock_create)
        await _collect(
            provider.chat(
                [Message(role="user", content="hi")],
                system_prompt="You are helpful",
            )
        )
        # 第一条消息应为 system
        assert captured_kwargs["messages"][0] == {
            "role": "system",
            "content": "You are helpful",
        }

    async def test_openai_no_system_prompt_when_empty(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """system_prompt 为空时不添加 system 消息。"""
        provider = OpenAICompatProvider(_provider_config())
        captured_kwargs: dict[str, Any] = {}

        async def _mock_create(**kwargs: Any) -> Any:
            captured_kwargs.update(kwargs)
            return _mock_stream_response(
                [
                    {
                        "id": "c1",
                        "object": "chat.completion.chunk",
                        "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
                    },
                ]
            )

        monkeypatch.setattr(provider, "_create_completion", _mock_create)
        await _collect(provider.chat([Message(role="user", content="hi")]))
        # 无 system 消息，第一条为 user
        assert captured_kwargs["messages"][0]["role"] == "user"

    async def test_openai_tools_added_to_kwargs(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """tools 非空时添加到 kwargs（覆盖 line 126）。"""
        provider = OpenAICompatProvider(_provider_config())
        captured_kwargs: dict[str, Any] = {}

        async def _mock_create(**kwargs: Any) -> Any:
            captured_kwargs.update(kwargs)
            return _mock_stream_response(
                [
                    {
                        "id": "c1",
                        "object": "chat.completion.chunk",
                        "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
                    },
                ]
            )

        monkeypatch.setattr(provider, "_create_completion", _mock_create)
        tools = [{"type": "function", "function": {"name": "test", "parameters": {}}}]
        await _collect(provider.chat([Message(role="user", content="hi")], tools=tools))
        assert "tools" in captured_kwargs
        assert captured_kwargs["tools"] == tools

    async def test_openai_thinking_enabled_adds_extra_body(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """thinking.enabled 时添加 extra_body（覆盖 line 135）。"""
        config = _provider_config()
        config.thinking = ThinkingConfig(enabled=True)
        provider = OpenAICompatProvider(config)
        captured_kwargs: dict[str, Any] = {}

        async def _mock_create(**kwargs: Any) -> Any:
            captured_kwargs.update(kwargs)
            return _mock_stream_response(
                [
                    {
                        "id": "c1",
                        "object": "chat.completion.chunk",
                        "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
                    },
                ]
            )

        monkeypatch.setattr(provider, "_create_completion", _mock_create)
        await _collect(provider.chat([Message(role="user", content="hi")]))
        assert "extra_body" in captured_kwargs
        assert captured_kwargs["extra_body"] == {"thinking": {"type": "enabled"}}

    async def test_openai_thinking_disabled_no_extra_body(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """thinking.disabled 时不添加 extra_body。"""
        config = _provider_config()
        config.thinking = ThinkingConfig(enabled=False)
        provider = OpenAICompatProvider(config)
        captured_kwargs: dict[str, Any] = {}

        async def _mock_create(**kwargs: Any) -> Any:
            captured_kwargs.update(kwargs)
            return _mock_stream_response(
                [
                    {
                        "id": "c1",
                        "object": "chat.completion.chunk",
                        "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
                    },
                ]
            )

        monkeypatch.setattr(provider, "_create_completion", _mock_create)
        await _collect(provider.chat([Message(role="user", content="hi")]))
        assert "extra_body" not in captured_kwargs

    async def test_anthropic_system_prompt_added_to_kwargs(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Anthropic system_prompt 非空时添加到 kwargs（覆盖 line 117）。"""
        provider = AnthropicProvider(_anthropic_config())
        captured_kwargs: dict[str, Any] = {}

        async def _mock_create(**kwargs: Any) -> Any:
            captured_kwargs.update(kwargs)
            return _MockAnthropicStreamResponse([])

        monkeypatch.setattr(provider, "_create_message", _mock_create)
        await _collect(
            provider.chat(
                [Message(role="user", content="hi")],
                system_prompt="You are Claude",
            )
        )
        assert captured_kwargs["system"] == "You are Claude"

    async def test_anthropic_no_system_prompt_when_empty(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Anthropic system_prompt 为空时不添加 system 参数。"""
        provider = AnthropicProvider(_anthropic_config())
        captured_kwargs: dict[str, Any] = {}

        async def _mock_create(**kwargs: Any) -> Any:
            captured_kwargs.update(kwargs)
            return _MockAnthropicStreamResponse([])

        monkeypatch.setattr(provider, "_create_message", _mock_create)
        await _collect(provider.chat([Message(role="user", content="hi")]))
        assert "system" not in captured_kwargs

    async def test_anthropic_tools_added_to_kwargs(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Anthropic tools 非空时添加到 kwargs（覆盖 line 122）。"""
        provider = AnthropicProvider(_anthropic_config())
        captured_kwargs: dict[str, Any] = {}

        async def _mock_create(**kwargs: Any) -> Any:
            captured_kwargs.update(kwargs)
            return _MockAnthropicStreamResponse([])

        monkeypatch.setattr(provider, "_create_message", _mock_create)
        tools = [{"name": "test", "description": "test tool", "input_schema": {}}]
        await _collect(provider.chat([Message(role="user", content="hi")], tools=tools))
        assert "tools" in captured_kwargs
        assert captured_kwargs["tools"] == tools


# ============================================================================
# TestErrorResponses：错误响应处理
# ============================================================================
