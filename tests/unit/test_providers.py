"""Provider 单元测试。

覆盖：
- format_tool_result / format_assistant_message 格式正确性
- _convert_messages 对 Message 对象和嵌套 dict 的还原
- 流式响应解析（respx mock HTTP，验证 AgentEvent 序列）
- 异常包装为 ProviderError
"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any

import anthropic
import httpx
import openai
import pytest
import respx
from pydantic import SecretStr

from codepilot.config import ProviderConfig, ThinkingConfig
from codepilot.exceptions import ProviderError
from codepilot.providers.anthropic import AnthropicProvider
from codepilot.providers.base import (
    Done,
    Message,
    TextDelta,
    ThinkingDelta,
    ToolCall,
    Usage,
)
from codepilot.providers.openai_compat import OpenAICompatProvider
from codepilot.resilience import CircuitOpenError, circuit_breaker_registry

# ============================================================================
# 常量与辅助函数
# ============================================================================

_DEEPSEEK_URL = "https://maas-coding-api.cn-huabei-1.xf-yun.com/v2/chat/completions"
_ANTHROPIC_URL = "https://maas-coding-api.cn-huabei-1.xf-yun.com/anthropic/v1/messages"


def _deepseek_config() -> ProviderConfig:
    """构造测试用 DeepSeek（OpenAI 兼容）ProviderConfig。"""
    return ProviderConfig(
        type="openai",
        api_key=SecretStr("sk-test-deepseek"),
        base_url="https://maas-coding-api.cn-huabei-1.xf-yun.com/v2",
        model="astron-code-latest",
        temperature=1.0,
        top_p=1.0,
    )


def _provider_config() -> ProviderConfig:
    """构造测试用 OpenAI 兼容 ProviderConfig。"""
    return _deepseek_config()


def _anthropic_config() -> ProviderConfig:
    """构造测试用 Anthropic ProviderConfig。"""
    return ProviderConfig(
        type="anthropic",
        api_key=SecretStr("sk-test-anthropic"),
        base_url="https://maas-coding-api.cn-huabei-1.xf-yun.com/anthropic",
        model="claude-3",
    )


def _openai_sse(chunks: list[dict[str, Any]]) -> bytes:
    """构建 OpenAI SSE 流式响应体。"""
    parts: list[str] = []
    for chunk in chunks:
        parts.append(f"data: {json.dumps(chunk)}\n\n")
    parts.append("data: [DONE]\n\n")
    return "".join(parts).encode("utf-8")


def _anthropic_sse(events: list[tuple[str, dict[str, Any]]]) -> bytes:
    """构建 Anthropic SSE 流式响应体。"""
    parts: list[str] = []
    for event_type, data in events:
        parts.append(f"event: {event_type}\n")
        parts.append(f"data: {json.dumps(data)}\n\n")
    return "".join(parts).encode("utf-8")


async def _collect(gen: Any) -> list[Any]:
    """收集异步生成器产出的所有事件。"""
    results: list[Any] = []
    async for item in gen:
        results.append(item)
    return results


def _sse_response(content: bytes) -> httpx.Response:
    """构造 SSE 流式 httpx 响应。"""
    return httpx.Response(
        200,
        content=content,
        headers={"content-type": "text/event-stream"},
    )


def _json_response(data: dict[str, Any]) -> httpx.Response:
    """构造 JSON httpx 响应。"""
    return httpx.Response(
        200,
        json=data,
        headers={"content-type": "application/json"},
    )


async def _no_sleep(_s: float) -> None:
    """异步 no-op sleep，用于跳过 tenacity 重试等待。"""
    pass


# ============================================================================
# 流式 chunks / events 参数表
# ============================================================================


# ---- DeepSeek (OpenAI 兼容) 流式 chunks ----

_DS_TEXT_CHUNKS: list[dict[str, Any]] = [
    {
        "id": "c1",
        "object": "chat.completion.chunk",
        "choices": [{"index": 0, "delta": {"content": "Hello"}, "finish_reason": None}],
    },
    {
        "id": "c1",
        "object": "chat.completion.chunk",
        "choices": [
            {"index": 0, "delta": {"content": " world"}, "finish_reason": None}
        ],
    },
    {
        "id": "c1",
        "object": "chat.completion.chunk",
        "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
        "usage": {
            "prompt_tokens": 10,
            "completion_tokens": 5,
            "total_tokens": 15,
        },
    },
]

_DS_THINKING_CHUNKS: list[dict[str, Any]] = [
    {
        "id": "c1",
        "object": "chat.completion.chunk",
        "choices": [
            {
                "index": 0,
                "delta": {"reasoning_content": "思考中..."},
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

_DS_TOOL_CALL_CHUNKS: list[dict[str, Any]] = [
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
                                "name": "get_weather",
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
                            "function": {"arguments": '{"city": "SF"}'},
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

# DeepSeek 流式事件校验表：(event_type, {attr: expected})
_DS_TEXT_CHECKS: list[tuple[type, dict[str, Any]]] = [
    (TextDelta, {"text": "Hello"}),
    (TextDelta, {"text": " world"}),
    (Usage, {"input_tokens": 10, "output_tokens": 5}),
    (Done, {"stop_reason": "stop"}),
]

_DS_THINKING_CHECKS: list[tuple[type, dict[str, Any]]] = [
    (ThinkingDelta, {"text": "思考中..."}),
    (TextDelta, {"text": "答案"}),
]

_DS_TOOL_CALL_CHECKS: list[tuple[type, dict[str, Any]]] = [
    (ToolCall, {"id": "call_1", "name": "get_weather", "arguments": {"city": "SF"}}),
    (Done, {"stop_reason": "tool_calls"}),
]


# ---- Anthropic 流式 events ----

_ANT_TEXT_EVENTS: list[tuple[str, dict[str, Any]]] = [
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
        "content_block_start",
        {
            "type": "content_block_start",
            "index": 0,
            "content_block": {"type": "text", "text": ""},
        },
    ),
    (
        "content_block_delta",
        {
            "type": "content_block_delta",
            "index": 0,
            "delta": {"type": "text_delta", "text": "Hello"},
        },
    ),
    (
        "content_block_delta",
        {
            "type": "content_block_delta",
            "index": 0,
            "delta": {"type": "text_delta", "text": " world"},
        },
    ),
    ("content_block_stop", {"type": "content_block_stop", "index": 0}),
    (
        "message_delta",
        {
            "type": "message_delta",
            "delta": {"stop_reason": "end_turn"},
            "usage": {"output_tokens": 5},
        },
    ),
    ("message_stop", {"type": "message_stop"}),
]

_ANT_THINKING_EVENTS: list[tuple[str, dict[str, Any]]] = [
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
            "delta": {"type": "thinking_delta", "thinking": "让我想想..."},
        },
    ),
    ("content_block_stop", {"type": "content_block_stop", "index": 0}),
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

_ANT_TOOL_CALL_EVENTS: list[tuple[str, dict[str, Any]]] = [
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
                "name": "get_weather",
                "input": {},
            },
        },
    ),
    (
        "content_block_delta",
        {
            "type": "content_block_delta",
            "index": 0,
            "delta": {"type": "input_json_delta", "partial_json": '{"city"'},
        },
    ),
    (
        "content_block_delta",
        {
            "type": "content_block_delta",
            "index": 0,
            "delta": {"type": "input_json_delta", "partial_json": ': "SF"}'},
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

# Anthropic 流式事件校验表
_ANT_TEXT_CHECKS: list[tuple[type, dict[str, Any]]] = [
    (Usage, {"input_tokens": 10}),
    (TextDelta, {"text": "Hello"}),
    (TextDelta, {"text": " world"}),
    (Usage, {"output_tokens": 5}),
    (Done, {"stop_reason": "end_turn"}),
]

_ANT_THINKING_CHECKS: list[tuple[type, dict[str, Any]]] = [
    (Usage, {"input_tokens": 5}),
    (ThinkingDelta, {"text": "让我想想..."}),
]

_ANT_TOOL_CALL_CHECKS: list[tuple[type, dict[str, Any]]] = [
    (Usage, {"input_tokens": 5}),
    (ToolCall, {"id": "toolu_1", "name": "get_weather", "arguments": {"city": "SF"}}),
    (Usage, {"output_tokens": 10}),
    (Done, {"stop_reason": "tool_use"}),
]


# ---- 流式事件断言辅助 ----


def _assert_events(
    events: list[Any],
    checks: list[tuple[type, dict[str, Any]]],
) -> None:
    """验证事件序列的类型和属性。

    checks 为 (EventClass, {attr: expected}) 列表，按索引逐一校验。
    额外断言最后一个事件为 Done。
    """
    for i, (event_type, attrs) in enumerate(checks):
        assert isinstance(events[i], event_type), (
            f"events[{i}] 应为 {event_type.__name__}，实际为 {type(events[i]).__name__}"
        )
        for key, value in attrs.items():
            assert getattr(events[i], key) == value, (
                f"events[{i}].{key} 应为 {value!r}，实际为 {getattr(events[i], key)!r}"
            )
    assert isinstance(events[-1], Done)


class _MockStreamChunk:
    """模拟 OpenAI 流式 chunk 对象。"""

    def __init__(self, data: dict[str, Any]) -> None:
        self._data = data

    @property
    def usage(self) -> Any:
        return self._data.get("usage")

    @property
    def choices(self) -> list[Any]:
        return self._data.get("choices", [])

    def __getattr__(self, name: str) -> Any:
        return self._data.get(name)


class _MockStreamDelta:
    """模拟 delta 对象。"""

    def __init__(self, data: dict[str, Any]) -> None:
        self._data = data

    @property
    def content(self) -> str | None:
        return self._data.get("content")

    def __getattr__(self, name: str) -> Any:
        return self._data.get(name)


class _MockStreamChoice:
    """模拟 choice 对象。"""

    def __init__(self, data: dict[str, Any]) -> None:
        self._data = data
        delta_data = data.get("delta", {})
        self.delta = _MockStreamDelta(delta_data)

    @property
    def finish_reason(self) -> str | None:
        return self._data.get("finish_reason")


class _MockStreamResponse:
    """模拟流式响应异步迭代器。"""

    def __init__(self, chunks: list[dict[str, Any]]) -> None:
        self._chunks = chunks

    def __aiter__(self) -> _MockStreamResponse:
        return self

    async def __anext__(self) -> _MockStreamChunk:
        if not self._chunks:
            raise StopAsyncIteration
        chunk_data = self._chunks.pop(0)
        chunk = _MockStreamChunk(chunk_data)
        # 替换 choices 中的 dict 为 _MockStreamChoice
        raw_choices = chunk_data.get("choices", [])
        chunk._data["choices"] = [_MockStreamChoice(c) for c in raw_choices]
        return chunk


def _mock_stream_response(chunks: list[dict[str, Any]]) -> _MockStreamResponse:
    """构造模拟的流式响应对象。"""
    return _MockStreamResponse(chunks)


class _MockNonStreamMessage:
    """模拟非流式响应中的 message 对象。"""

    def __init__(self, data: dict[str, Any]) -> None:
        self._data = data
        self.content = data.get("content", "")
        self.tool_calls = data.get("tool_calls")
        self.role = data.get("role", "assistant")

    def __getattr__(self, name: str) -> Any:
        return self._data.get(name)


class _MockNonStreamChoice:
    """模拟非流式响应中的 choice 对象。"""

    def __init__(self, data: dict[str, Any]) -> None:
        self._data = data
        self.message = _MockNonStreamMessage(data.get("message", {}))
        self.finish_reason = data.get("finish_reason")

    def __getattr__(self, name: str) -> Any:
        return self._data.get(name)


class _MockUsage:
    """模拟 usage 对象。"""

    def __init__(self, data: dict[str, Any]) -> None:
        self.prompt_tokens = data.get("prompt_tokens", 0)
        self.completion_tokens = data.get("completion_tokens", 0)
        self.total_tokens = data.get("total_tokens", 0)


class _MockNonStreamResponse:
    """模拟非流式响应对象。"""

    def __init__(self, data: dict[str, Any]) -> None:
        self._data = data
        self.usage = _MockUsage(data.get("usage", {})) if "usage" in data else None
        raw_choices = data.get("choices", [])
        self.choices = [_MockNonStreamChoice(c) for c in raw_choices]
        self.id = data.get("id")
        self.object = data.get("object")


# ============================================================================
# TestFormatToolResult
# ============================================================================


class TestFormatToolResult:
    """format_tool_result 格式正确性测试。"""

    def test_deepseek_format_tool_result(self) -> None:
        """DeepSeek 工具结果为 OpenAI tool 消息格式。"""
        provider = OpenAICompatProvider(_provider_config())
        result = provider.format_tool_result(
            role="tool",
            tool_call_id="call_123",
            content="文件内容",
        )
        assert result["role"] == "tool"
        assert result["tool_call_id"] == "call_123"
        assert result["content"] == "文件内容"
        # 确认 TypedDict 键集
        assert set(result.keys()) == {"role", "tool_call_id", "content"}

    def test_anthropic_format_tool_result(self) -> None:
        """Anthropic 工具结果为 user 角色 + tool_result block。"""
        provider = AnthropicProvider(_anthropic_config())
        result = provider.format_tool_result(
            role="user",
            tool_call_id="toolu_456",
            content="执行成功",
        )
        assert result["role"] == "user"
        assert isinstance(result["content"], list)
        assert len(result["content"]) == 1
        block = result["content"][0]
        assert block["type"] == "tool_result"
        assert block["tool_use_id"] == "toolu_456"
        assert block["content"] == "执行成功"


# ============================================================================
# TestFormatAssistantMessage
# ============================================================================


class TestFormatAssistantMessage:
    """format_assistant_message 格式正确性测试。"""

    @pytest.mark.parametrize(
        "provider_factory,text,tool_calls,expected_role",
        [
            (_provider_config, "你好", [], "assistant"),
            (_anthropic_config, "你好", [], "assistant"),
        ],
    )
    def test_no_tool_calls_role(
        self,
        provider_factory: Any,
        text: str,
        tool_calls: list,
        expected_role: str,
    ) -> None:
        """无工具调用时 role 为 assistant。"""
        config = provider_factory()
        if config.type == "openai":
            provider = OpenAICompatProvider(config)
        else:
            provider = AnthropicProvider(config)
        result = provider.format_assistant_message(text, tool_calls)
        assert result["role"] == expected_role

    def test_deepseek_no_tool_calls(self) -> None:
        """DeepSeek 无工具调用时仅含 role 和 content。"""
        provider = OpenAICompatProvider(_provider_config())
        result = provider.format_assistant_message("你好", [])
        assert result["role"] == "assistant"
        assert result["content"] == "你好"
        assert "tool_calls" not in result

    def test_deepseek_with_tool_calls(self) -> None:
        """DeepSeek 有工具调用时包含 tool_calls 列表。"""
        provider = OpenAICompatProvider(_provider_config())
        calls = [
            ToolCall(id="call_1", name="get_weather", arguments={"city": "SF"}),
            ToolCall(id="call_2", name="get_time", arguments={}),
        ]
        result = provider.format_assistant_message("", calls)
        assert result["role"] == "assistant"
        assert result["content"] == ""
        tc_list = result["tool_calls"]
        assert len(tc_list) == 2
        assert tc_list[0]["id"] == "call_1"
        assert tc_list[0]["type"] == "function"
        assert tc_list[0]["function"]["name"] == "get_weather"
        # arguments 为 JSON 字符串
        assert json.loads(tc_list[0]["function"]["arguments"]) == {"city": "SF"}
        assert json.loads(tc_list[1]["function"]["arguments"]) == {}

    def test_anthropic_no_tool_calls(self) -> None:
        """Anthropic 无工具调用时 content 仅含 text block。"""
        provider = AnthropicProvider(_anthropic_config())
        result = provider.format_assistant_message("你好", [])
        assert result["role"] == "assistant"
        assert len(result["content"]) == 1
        assert result["content"][0]["type"] == "text"
        assert result["content"][0]["text"] == "你好"

    def test_anthropic_with_tool_calls(self) -> None:
        """Anthropic 有工具调用时 content 含 text 和 tool_use block。"""
        provider = AnthropicProvider(_anthropic_config())
        calls = [
            ToolCall(id="toolu_1", name="search", arguments={"q": "test"}),
        ]
        result = provider.format_assistant_message("正在搜索", calls)
        assert result["role"] == "assistant"
        assert len(result["content"]) == 2
        assert result["content"][0]["type"] == "text"
        assert result["content"][0]["text"] == "正在搜索"
        block = result["content"][1]
        assert block["type"] == "tool_use"
        assert block["id"] == "toolu_1"
        assert block["name"] == "search"
        assert block["input"] == {"q": "test"}

    def test_anthropic_empty_text_with_tool_calls(self) -> None:
        """Anthropic 空文本 + 工具调用时 content 不含 text block。"""
        provider = AnthropicProvider(_anthropic_config())
        calls = [ToolCall(id="toolu_2", name="run", arguments={})]
        result = provider.format_assistant_message("", calls)
        assert result["role"] == "assistant"
        # 空文本不产生 text block
        assert len(result["content"]) == 1
        assert result["content"][0]["type"] == "tool_use"


# ============================================================================
# TestConvertMessages
# ============================================================================


class TestConvertMessages:
    """_convert_messages 消息转换测试。"""

    def test_deepseek_convert_str_content(self) -> None:
        """DeepSeek 字符串 content 转为标准格式。"""
        provider = OpenAICompatProvider(_provider_config())
        messages = [
            Message(role="user", content="你好"),
            Message(role="assistant", content="你好，有什么可以帮你？"),
        ]
        result = provider._convert_messages(messages)
        assert len(result) == 2
        assert result[0] == {"role": "user", "content": "你好"}
        assert result[1] == {
            "role": "assistant",
            "content": "你好，有什么可以帮你？",
        }

    def test_deepseek_convert_nested_dict_content(self) -> None:
        """DeepSeek 嵌套 dict content（含 role 键）被提取。"""
        provider = OpenAICompatProvider(_provider_config())
        # 模拟 format_assistant_message 输出存为 content
        inner = {"role": "assistant", "content": "回复", "tool_calls": []}
        messages = [Message(role="assistant", content=inner)]
        result = provider._convert_messages(messages)
        assert result[0] == inner

    def test_deepseek_convert_raw_dict(self) -> None:
        """DeepSeek 原始 dict 透传，嵌套 dict content 被提取。"""
        provider = OpenAICompatProvider(_provider_config())
        # 原始 dict（如 format_tool_result 输出）
        tool_msg = {
            "role": "tool",
            "tool_call_id": "call_1",
            "content": "结果",
        }
        # 嵌套 dict content
        nested = {
            "role": "user",
            "content": {"role": "assistant", "content": "内层"},
        }
        result = provider._convert_messages([tool_msg, nested])
        assert result[0] == tool_msg
        assert result[1] == {"role": "assistant", "content": "内层"}

    def test_anthropic_convert_str_content(self) -> None:
        """Anthropic 字符串 content 转为标准格式。"""
        provider = AnthropicProvider(_anthropic_config())
        messages = [Message(role="user", content="你好")]
        result = provider._convert_messages(messages)
        assert result == [{"role": "user", "content": "你好"}]

    def test_anthropic_convert_nested_dict_content(self) -> None:
        """Anthropic 嵌套 dict content（含 role 键）被提取。"""
        provider = AnthropicProvider(_anthropic_config())
        inner = {
            "role": "assistant",
            "content": [{"type": "text", "text": "回复"}],
        }
        messages = [Message(role="assistant", content=inner)]
        result = provider._convert_messages(messages)
        assert result[0] == inner

    def test_anthropic_convert_raw_dict(self) -> None:
        """Anthropic 原始 dict 透传。"""
        provider = AnthropicProvider(_anthropic_config())
        tool_msg = {
            "role": "user",
            "content": [{"type": "tool_result", "tool_use_id": "t1", "content": "ok"}],
        }
        result = provider._convert_messages([tool_msg])
        assert result[0] == tool_msg


# ============================================================================
# TestStreamingParse
# ============================================================================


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


class TestErrorHandling:
    """异常包装测试。"""

    @pytest.mark.parametrize(
        "config_factory,provider_class,url,response_body,error_match",
        [
            pytest.param(
                _provider_config,
                OpenAICompatProvider,
                _DEEPSEEK_URL,
                {"error": {"message": "Internal error", "type": "server_error"}},
                "OpenAI 兼容",
                id="deepseek",
            ),
            pytest.param(
                _anthropic_config,
                AnthropicProvider,
                _ANTHROPIC_URL,
                {
                    "type": "error",
                    "error": {"type": "server_error", "message": "Internal error"},
                },
                "Anthropic",
                id="anthropic",
            ),
        ],
    )
    async def test_api_error_raises_provider_error(
        self,
        monkeypatch: pytest.MonkeyPatch,
        config_factory: Any,
        provider_class: type,
        url: str,
        response_body: dict[str, Any],
        error_match: str,
    ) -> None:
        """API 错误包装为 ProviderError。"""

        async def _instant_sleep(_s: float) -> None:
            pass

        monkeypatch.setattr(asyncio, "sleep", _instant_sleep)

        with respx.mock:
            respx.post(url).mock(return_value=httpx.Response(500, json=response_body))
            provider = provider_class(config_factory())
            with pytest.raises(ProviderError, match=error_match):
                await _collect(provider.chat([Message(role="user", content="hi")]))

    async def test_deepseek_stream_options_fallback(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """stream_options 不被支持时回退移除该参数并重试成功。"""

        provider = OpenAICompatProvider(_provider_config())

        # 构造成功的流式响应
        chunks = [
            {
                "id": "c1",
                "object": "chat.completion.chunk",
                "choices": [
                    {"index": 0, "delta": {"content": "OK"}, "finish_reason": None}
                ],
            },
            {
                "id": "c1",
                "object": "chat.completion.chunk",
                "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
            },
        ]

        call_count = 0

        async def _mock_create_completion(**kwargs: Any) -> Any:
            nonlocal call_count
            call_count += 1
            if call_count == 1:
                # 第一次调用：带 stream_options，抛出 APIError
                assert "stream_options" in kwargs
                raise openai.APIError(
                    message="stream_options not supported",
                    request=None,
                    body=None,
                )
            # 第二次调用：不带 stream_options，返回成功
            assert "stream_options" not in kwargs
            return _mock_stream_response(chunks)

        # 直接 mock _create_completion，绕过 tenacity 重试
        monkeypatch.setattr(provider, "_create_completion", _mock_create_completion)

        events = await _collect(provider.chat([Message(role="user", content="hi")]))
        # 验证回退成功
        assert call_count == 2
        assert isinstance(events[0], TextDelta)
        assert events[0].text == "OK"
        assert isinstance(events[-1], Done)

    async def test_deepseek_stream_options_fallback_both_fail(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """stream_options 回退后仍然失败时抛出 ProviderError。"""

        provider = OpenAICompatProvider(_provider_config())

        call_count = 0

        async def _mock_create_completion(**kwargs: Any) -> Any:
            nonlocal call_count
            call_count += 1
            raise openai.APIError(
                message=f"error on call {call_count}",
                request=None,
                body=None,
            )

        # 直接 mock _create_completion，绕过 tenacity 重试
        monkeypatch.setattr(provider, "_create_completion", _mock_create_completion)

        with pytest.raises(ProviderError, match="OpenAI 兼容"):
            await _collect(provider.chat([Message(role="user", content="hi")]))
        assert call_count == 2


# ============================================================================
# TestProviderDifferences：Provider 差异专项测试
# ============================================================================


class TestProviderDifferences:
    """Provider 差异专项测试。

    覆盖：
    - OpenAICompatProvider 与 AnthropicProvider 的工具定义格式差异
    - OpenAICompatProvider 的 stream_options 降级逻辑
    - AnthropicProvider 的 content-block 架构处理
    - 两种 Provider 对 ToolCall 的解析差异
    """

    # ------------------------------------------------------------------
    # 1. 工具定义格式差异
    # ------------------------------------------------------------------

    def test_tool_result_format_difference(self) -> None:
        """OpenAI 工具结果为扁平 tool 消息；Anthropic 为 user 角色 + content blocks。"""
        openai_provider = OpenAICompatProvider(_provider_config())
        anthropic_provider = AnthropicProvider(_anthropic_config())

        openai_result = openai_provider.format_tool_result(
            role="tool", tool_call_id="call_1", content="结果"
        )
        anthropic_result = anthropic_provider.format_tool_result(
            role="user", tool_call_id="toolu_1", content="结果"
        )

        # OpenAI：扁平结构，role=tool，顶层 tool_call_id
        assert openai_result["role"] == "tool"
        assert isinstance(openai_result["content"], str)
        assert openai_result["tool_call_id"] == "call_1"
        # 无 content blocks
        assert not isinstance(openai_result["content"], list)

        # Anthropic：role=user，content 为 content blocks 列表
        assert anthropic_result["role"] == "user"
        assert isinstance(anthropic_result["content"], list)
        block = anthropic_result["content"][0]
        assert block["type"] == "tool_result"
        assert block["tool_use_id"] == "toolu_1"

    def test_assistant_message_format_difference(self) -> None:
        """OpenAI assistant 消息用顶层 tool_calls 列表；Anthropic 用 content blocks。"""
        openai_provider = OpenAICompatProvider(_provider_config())
        anthropic_provider = AnthropicProvider(_anthropic_config())

        calls = [ToolCall(id="id_1", name="search", arguments={"q": "test"})]

        openai_msg = openai_provider.format_assistant_message("搜索中", calls)
        anthropic_msg = anthropic_provider.format_assistant_message("搜索中", calls)

        # OpenAI：content 为字符串，tool_calls 为顶层列表
        assert isinstance(openai_msg["content"], str)
        assert openai_msg["content"] == "搜索中"
        assert "tool_calls" in openai_msg
        tc = openai_msg["tool_calls"][0]
        assert tc["type"] == "function"
        assert tc["function"]["name"] == "search"
        # arguments 是 JSON 字符串
        assert isinstance(tc["function"]["arguments"], str)
        assert json.loads(tc["function"]["arguments"]) == {"q": "test"}

        # Anthropic：content 为 blocks 列表，含 text + tool_use
        assert isinstance(anthropic_msg["content"], list)
        assert len(anthropic_msg["content"]) == 2
        assert anthropic_msg["content"][0]["type"] == "text"
        assert anthropic_msg["content"][0]["text"] == "搜索中"
        tool_block = anthropic_msg["content"][1]
        assert tool_block["type"] == "tool_use"
        assert tool_block["name"] == "search"
        # input 是 dict，非 JSON 字符串
        assert isinstance(tool_block["input"], dict)
        assert tool_block["input"] == {"q": "test"}

    # ------------------------------------------------------------------
    # 2. stream_options 降级逻辑
    # ------------------------------------------------------------------

    async def test_stream_options_removed_on_api_error(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """stream_options 导致 APIError 时，移除后重试成功。"""
        provider = OpenAICompatProvider(_provider_config())

        chunks = [
            {
                "id": "c1",
                "object": "chat.completion.chunk",
                "choices": [
                    {
                        "index": 0,
                        "delta": {"content": "降级成功"},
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

        call_count = 0
        captured_kwargs: list[dict[str, Any]] = []

        async def _mock_create_completion(**kwargs: Any) -> Any:
            nonlocal call_count
            call_count += 1
            captured_kwargs.append(dict(kwargs))
            if call_count == 1:
                # 第一次带 stream_options，模拟不支持
                raise openai.APIError(
                    message="stream_options is not supported",
                    request=None,
                    body=None,
                )
            # 第二次不带 stream_options，成功
            return _mock_stream_response(chunks)

        monkeypatch.setattr(provider, "_create_completion", _mock_create_completion)

        events = await _collect(provider.chat([Message(role="user", content="hi")]))

        # 第一次调用应有 stream_options
        assert "stream_options" in captured_kwargs[0]
        # 第二次调用不应有 stream_options
        assert "stream_options" not in captured_kwargs[1]
        # 最终成功返回
        assert call_count == 2
        assert isinstance(events[0], TextDelta)
        assert events[0].text == "降级成功"

    async def test_stream_options_not_removed_when_absent(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """非流式请求不添加 stream_options，无需降级。"""
        provider = OpenAICompatProvider(_provider_config())

        resp = {
            "id": "c1",
            "object": "chat.completion",
            "choices": [
                {
                    "index": 0,
                    "message": {"role": "assistant", "content": "非流式回复"},
                    "finish_reason": "stop",
                }
            ],
            "usage": {"prompt_tokens": 5, "completion_tokens": 3, "total_tokens": 8},
        }

        captured_kwargs: list[dict[str, Any]] = []

        async def _mock_create_completion(**kwargs: Any) -> Any:
            captured_kwargs.append(dict(kwargs))
            # 直接返回非流式响应对象
            return _MockNonStreamResponse(resp)

        monkeypatch.setattr(provider, "_create_completion", _mock_create_completion)

        events = await _collect(
            provider.chat([Message(role="user", content="hi")], stream=False)
        )

        # 非流式请求不应有 stream_options
        assert "stream_options" not in captured_kwargs[0]
        assert isinstance(events[1], TextDelta)
        assert events[1].text == "非流式回复"

    # ------------------------------------------------------------------
    # 3. Anthropic content-block 架构处理
    # ------------------------------------------------------------------

    def test_anthropic_text_only_content_blocks(self) -> None:
        """Anthropic 纯文本消息：content 为单个 text block 列表。"""
        provider = AnthropicProvider(_anthropic_config())
        result = provider.format_assistant_message("纯文本回复", [])
        assert result["role"] == "assistant"
        assert len(result["content"]) == 1
        assert result["content"][0] == {"type": "text", "text": "纯文本回复"}

    def test_anthropic_tool_use_only_content_blocks(self) -> None:
        """Anthropic 仅工具调用（空文本）：content 不含 text block。"""
        provider = AnthropicProvider(_anthropic_config())
        calls = [ToolCall(id="toolu_1", name="run", arguments={"cmd": "ls"})]
        result = provider.format_assistant_message("", calls)
        assert result["role"] == "assistant"
        # 空文本不产生 text block
        text_blocks = [b for b in result["content"] if b["type"] == "text"]
        assert len(text_blocks) == 0
        tool_blocks = [b for b in result["content"] if b["type"] == "tool_use"]
        assert len(tool_blocks) == 1
        assert tool_blocks[0]["id"] == "toolu_1"
        assert tool_blocks[0]["input"] == {"cmd": "ls"}

    def test_anthropic_mixed_content_blocks(self) -> None:
        """Anthropic 文本 + 工具调用：content 含 text + tool_use blocks。"""
        provider = AnthropicProvider(_anthropic_config())
        calls = [
            ToolCall(id="toolu_1", name="search", arguments={"q": "a"}),
            ToolCall(id="toolu_2", name="run", arguments={"cmd": "ls"}),
        ]
        result = provider.format_assistant_message("执行两个工具", calls)
        assert result["role"] == "assistant"
        # 1 text + 2 tool_use = 3 blocks
        assert len(result["content"]) == 3
        assert result["content"][0]["type"] == "text"
        assert result["content"][1]["type"] == "tool_use"
        assert result["content"][2]["type"] == "tool_use"
        # 验证 input 是 dict（非 JSON 字符串）
        assert isinstance(result["content"][1]["input"], dict)
        assert isinstance(result["content"][2]["input"], dict)

    # ------------------------------------------------------------------
    # 4. ToolCall 解析差异
    # ------------------------------------------------------------------

    async def test_openai_tool_call_arguments_is_json_string(self) -> None:
        """OpenAI 流式 ToolCall：arguments 是 JSON 字符串，解析后为 dict。"""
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
                                        "arguments": (
                                            '{"path": "/tmp/f.txt", "content": "hello"}'
                                        ),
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
        # arguments 应被解析为 dict（原始为 JSON 字符串）
        assert tool_calls[0].arguments == {"path": "/tmp/f.txt", "content": "hello"}
        assert isinstance(tool_calls[0].arguments, dict)

    async def test_anthropic_tool_call_input_is_dict(self) -> None:
        """Anthropic 流式 ToolCall：input_json_delta 累积后解析为 dict。"""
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
                    "delta": {"type": "input_json_delta", "partial_json": '{"path": '},
                },
            ),
            (
                "content_block_delta",
                {
                    "type": "content_block_delta",
                    "index": 0,
                    "delta": {
                        "type": "input_json_delta",
                        "partial_json": '"/tmp/f.txt", "content": "hello"}',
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
                provider.chat([Message(role="user", content="编辑文件")])
            )
        tool_calls = [e for e in events if isinstance(e, ToolCall)]
        assert len(tool_calls) == 1
        # Anthropic 的 input 直接是 dict
        assert tool_calls[0].arguments == {"path": "/tmp/f.txt", "content": "hello"}
        assert isinstance(tool_calls[0].arguments, dict)

    async def test_tool_call_parsing_difference_side_by_side(self) -> None:
        """对比两种 Provider 对相同工具调用的解析结果一致性。

        虽然 wire 格式不同（OpenAI: JSON 字符串, Anthropic: dict），
        但最终解析出的 ToolCall.arguments 应为相同的 dict。
        """
        # OpenAI 侧：arguments 为 JSON 字符串
        openai_chunks = [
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
                                    "function": {"name": "read", "arguments": ""},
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
                                    "function": {"arguments": '{"file": "a.py"}'},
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
        # Anthropic 侧：input_json_delta 累积
        anthropic_events = [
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
                        "name": "read",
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
                        "partial_json": '{"file": "a.py"}',
                    },
                },
            ),
            ("content_block_stop", {"type": "content_block_stop", "index": 0}),
            (
                "message_delta",
                {
                    "type": "message_delta",
                    "delta": {"stop_reason": "tool_use"},
                    "usage": {"output_tokens": 5},
                },
            ),
            ("message_stop", {"type": "message_stop"}),
        ]

        with respx.mock:
            respx.post(_DEEPSEEK_URL).mock(
                return_value=_sse_response(_openai_sse(openai_chunks))
            )
            openai_provider = OpenAICompatProvider(_provider_config())
            openai_events = await _collect(
                openai_provider.chat([Message(role="user", content="读文件")])
            )

        with respx.mock:
            respx.post(_ANTHROPIC_URL).mock(
                return_value=_sse_response(_anthropic_sse(anthropic_events))
            )
            anthropic_provider = AnthropicProvider(_anthropic_config())
            anthropic_events = await _collect(
                anthropic_provider.chat([Message(role="user", content="读文件")])
            )

        openai_tc = [e for e in openai_events if isinstance(e, ToolCall)][0]
        anthropic_tc = [e for e in anthropic_events if isinstance(e, ToolCall)][0]

        # 两种 Provider 解析出的 arguments 应一致
        assert openai_tc.arguments == anthropic_tc.arguments
        assert openai_tc.arguments == {"file": "a.py"}
        # name 也应一致
        assert openai_tc.name == anthropic_tc.name == "read"


# ============================================================================
# TestLoopDetector：循环检测器测试
# ============================================================================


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


class TestAnthropicSpecialHandling:
    """Anthropic Provider 特殊处理测试。"""

    @pytest.mark.parametrize(
        "content,expect_is_error",
        [
            pytest.param("Error: file not found", True, id="error_prefix"),
            pytest.param("文件内容读取成功", False, id="success_content"),
        ],
    )
    def test_tool_result_is_error_flag(
        self, content: str, expect_is_error: bool
    ) -> None:
        """工具结果的 is_error 标志由内容前缀决定。"""
        provider = AnthropicProvider(_anthropic_config())
        result = provider.format_tool_result(
            role="user",
            tool_call_id="toolu_1",
            content=content,
        )
        block = result["content"][0]
        if expect_is_error:
            assert block["is_error"] is True
        else:
            assert "is_error" not in block

    def test_thinking_blocks_preserved_in_convert_messages(self) -> None:
        """assistant 消息中的 thinking blocks 被原样保留。"""
        provider = AnthropicProvider(_anthropic_config())
        # 模拟含 thinking block 的 assistant 消息
        content_with_thinking = [
            {"type": "thinking", "thinking": "让我分析一下..."},
            {"type": "text", "text": "这是回复"},
        ]
        messages = [
            Message(role="assistant", content=content_with_thinking),
        ]
        result = provider._convert_messages(messages)
        # thinking block 应被原样保留
        assert result[0]["role"] == "assistant"
        assert isinstance(result[0]["content"], list)
        assert len(result[0]["content"]) == 2
        assert result[0]["content"][0]["type"] == "thinking"
        assert result[0]["content"][0]["thinking"] == "让我分析一下..."
        assert result[0]["content"][1]["type"] == "text"

    def test_thinking_blocks_with_tool_use_preserved(self) -> None:
        """assistant 消息中 thinking + tool_use blocks 被完整保留。"""
        provider = AnthropicProvider(_anthropic_config())
        content_with_thinking = [
            {"type": "thinking", "thinking": "需要读取文件..."},
            {
                "type": "tool_use",
                "id": "toolu_1",
                "name": "read_file",
                "input": {"path": "a.py"},
            },
        ]
        messages = [
            Message(role="assistant", content=content_with_thinking),
        ]
        result = provider._convert_messages(messages)
        assert len(result[0]["content"]) == 2
        assert result[0]["content"][0]["type"] == "thinking"
        assert result[0]["content"][1]["type"] == "tool_use"


# ============================================================================
# TestFinishReasonLength：finish_reason="length" 截断提示测试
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


class TestRetryBehavior:
    """覆盖 _create_completion 的 tenacity 重试逻辑（lines 152-153, 172-173）。

    验证 wait_exponential_jitter + retry_if_exception_type 行为：
    - 可重试异常（RateLimitError/InternalServerError）触发重试
    - 不可重试异常（BadRequestError）立即传播
    - 重试 3 次后仍失败则抛出原始异常
    """

    async def test_openai_retry_on_rate_limit(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """RateLimitError 触发重试，3 次后抛出 ProviderError（覆盖 retry 逻辑）。"""
        monkeypatch.setattr(asyncio, "sleep", _no_sleep)

        with respx.mock:
            respx.post(_DEEPSEEK_URL).mock(
                return_value=httpx.Response(
                    429,
                    json={"error": {"message": "Rate limited", "type": "rate_limit"}},
                )
            )
            provider = OpenAICompatProvider(_provider_config())
            with pytest.raises(ProviderError, match="OpenAI 兼容"):
                await _collect(
                    provider.chat([Message(role="user", content="hi")], stream=False)
                )
            # 3 次重试
            assert respx.calls.call_count == 3

    async def test_openai_retry_on_internal_server_error(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """InternalServerError 触发重试，3 次后抛出 ProviderError。"""
        monkeypatch.setattr(asyncio, "sleep", _no_sleep)

        with respx.mock:
            respx.post(_DEEPSEEK_URL).mock(
                return_value=httpx.Response(
                    500,
                    json={
                        "error": {"message": "Internal error", "type": "server_error"}
                    },
                )
            )
            provider = OpenAICompatProvider(_provider_config())
            with pytest.raises(ProviderError, match="OpenAI 兼容"):
                await _collect(
                    provider.chat([Message(role="user", content="hi")], stream=False)
                )
            assert respx.calls.call_count == 3

    async def test_openai_non_retryable_exception_no_retry(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """BadRequestError 不可重试，立即抛出（覆盖 retry_if_exception_type 过滤）。"""
        monkeypatch.setattr(asyncio, "sleep", _no_sleep)

        with respx.mock:
            respx.post(_DEEPSEEK_URL).mock(
                return_value=httpx.Response(
                    400,
                    json={
                        "error": {
                            "message": "Bad request",
                            "type": "invalid_request_error",
                        }
                    },
                )
            )
            provider = OpenAICompatProvider(_provider_config())
            with pytest.raises(ProviderError, match="OpenAI 兼容"):
                await _collect(
                    provider.chat([Message(role="user", content="hi")], stream=False)
                )
            # 不可重试异常只调用 1 次
            assert respx.calls.call_count == 1

    async def test_openai_retry_succeeds_on_second_attempt(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """第一次 RateLimitError，第二次成功，验证重试后恢复。"""
        sleep_calls: list[float] = []

        async def _record_sleep(s: float) -> None:
            sleep_calls.append(s)

        monkeypatch.setattr(asyncio, "sleep", _record_sleep)

        resp = {
            "id": "c1",
            "object": "chat.completion",
            "choices": [
                {
                    "index": 0,
                    "message": {"role": "assistant", "content": "恢复成功"},
                    "finish_reason": "stop",
                }
            ],
            "usage": {"prompt_tokens": 5, "completion_tokens": 3, "total_tokens": 8},
        }

        with respx.mock:
            route = respx.post(_DEEPSEEK_URL).mock(
                side_effect=[
                    httpx.Response(
                        429,
                        json={
                            "error": {"message": "Rate limited", "type": "rate_limit"}
                        },
                    ),
                    _json_response(resp),
                ]
            )
            provider = OpenAICompatProvider(_provider_config())
            events = await _collect(
                provider.chat([Message(role="user", content="hi")], stream=False)
            )
            assert route.call_count == 2
            # 验证有重试 sleep 调用（wait_exponential_jitter）
            assert len(sleep_calls) >= 1
            assert isinstance(events[1], TextDelta)
            assert events[1].text == "恢复成功"

    async def test_anthropic_retry_on_rate_limit(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Anthropic RateLimitError 触发重试，3 次后抛出 ProviderError。"""
        monkeypatch.setattr(asyncio, "sleep", _no_sleep)

        with respx.mock:
            respx.post(_ANTHROPIC_URL).mock(
                return_value=httpx.Response(
                    429,
                    json={
                        "type": "error",
                        "error": {
                            "type": "rate_limit_error",
                            "message": "Rate limited",
                        },
                    },
                )
            )
            provider = AnthropicProvider(_anthropic_config())
            with pytest.raises(ProviderError, match="Anthropic"):
                await _collect(
                    provider.chat([Message(role="user", content="hi")], stream=False)
                )
            assert respx.calls.call_count == 3

    async def test_anthropic_non_retryable_exception_no_retry(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Anthropic BadRequestError 不可重试，立即抛出。"""
        monkeypatch.setattr(asyncio, "sleep", _no_sleep)

        with respx.mock:
            respx.post(_ANTHROPIC_URL).mock(
                return_value=httpx.Response(
                    400,
                    json={
                        "type": "error",
                        "error": {
                            "type": "invalid_request_error",
                            "message": "Bad request",
                        },
                    },
                )
            )
            provider = AnthropicProvider(_anthropic_config())
            with pytest.raises(ProviderError, match="Anthropic"):
                await _collect(
                    provider.chat([Message(role="user", content="hi")], stream=False)
                )
            assert respx.calls.call_count == 1


# ============================================================================
# TestCircuitBreakerIntegration：熔断器集成测试
# ============================================================================


class TestCircuitBreakerIntegration:
    """覆盖 CircuitOpenError → ProviderError 转换（lines 152-153, 135-137）。"""

    async def test_openai_circuit_open_raises_provider_error(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """熔断器开启时抛出 ProviderError（覆盖 152-153）。"""
        provider = OpenAICompatProvider(_provider_config())

        async def _raise_circuit_open(*args: Any, **kwargs: Any) -> Any:
            raise CircuitOpenError("熔断器开启")

        monkeypatch.setattr(provider._circuit_breaker, "call", _raise_circuit_open)

        with pytest.raises(ProviderError, match="熔断器"):
            await _collect(provider.chat([Message(role="user", content="hi")]))

    async def test_anthropic_circuit_open_raises_provider_error(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Anthropic 熔断器开启时抛出 ProviderError（覆盖 135-137）。"""
        provider = AnthropicProvider(_anthropic_config())

        async def _raise_circuit_open(*args: Any, **kwargs: Any) -> Any:
            raise CircuitOpenError("熔断器开启")

        monkeypatch.setattr(provider._circuit_breaker, "call", _raise_circuit_open)

        with pytest.raises(ProviderError, match="熔断器"):
            await _collect(provider.chat([Message(role="user", content="hi")]))

    def test_circuit_breaker_registry_returns_same_instance(self) -> None:
        """circuit_breaker_registry.get() 同名返回同一实例。"""
        cb1 = circuit_breaker_registry.get("test-provider-same")
        cb2 = circuit_breaker_registry.get("test-provider-same")
        assert cb1 is cb2

    def test_circuit_breaker_registry_different_names(self) -> None:
        """circuit_breaker_registry.get() 不同名返回不同实例。"""
        cb1 = circuit_breaker_registry.get("test-provider-a")
        cb2 = circuit_breaker_registry.get("test-provider-b")
        assert cb1 is not cb2

    def test_openai_provider_creates_circuit_breaker(self) -> None:
        """OpenAICompatProvider 初始化时创建熔断器。"""
        provider = OpenAICompatProvider(_provider_config())
        assert provider._circuit_breaker is not None
        assert "provider-openai-" in provider._circuit_breaker.name

    def test_anthropic_provider_creates_circuit_breaker(self) -> None:
        """AnthropicProvider 初始化时创建熔断器。"""
        provider = AnthropicProvider(_anthropic_config())
        assert provider._circuit_breaker is not None
        assert "provider-anthropic-" in provider._circuit_breaker.name


# ============================================================================
# TestStreamingStallProtection：流式响应 stall 保护
# ============================================================================


class _SlowStreamResponse:
    """模拟慢速流式响应，__anext__ 延迟返回触发 TimeoutError。"""

    def __init__(
        self, delay: float, chunks: list[dict[str, Any]] | None = None
    ) -> None:
        self._delay = delay
        self._chunks = chunks or []

    def __aiter__(self) -> _SlowStreamResponse:
        return self

    async def __anext__(self) -> Any:
        await asyncio.sleep(self._delay)
        if not self._chunks:
            raise StopAsyncIteration
        chunk_data = self._chunks.pop(0)
        chunk = _MockStreamChunk(chunk_data)
        raw_choices = chunk_data.get("choices", [])
        chunk._data["choices"] = [_MockStreamChoice(c) for c in raw_choices]
        return chunk


class _SlowAnthropicStreamResponse:
    """模拟慢速 Anthropic 流式响应。"""

    def __init__(self, delay: float) -> None:
        self._delay = delay

    def __aiter__(self) -> _SlowAnthropicStreamResponse:
        return self

    async def __anext__(self) -> Any:
        await asyncio.sleep(self._delay)
        raise StopAsyncIteration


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


class TestErrorResponses:
    """覆盖错误响应处理（429/500/overloaded_error）。"""

    @pytest.mark.parametrize(
        "status_code,error_body",
        [
            pytest.param(
                429,
                {"error": {"message": "Rate limited", "type": "rate_limit"}},
                id="rate_limit_429",
            ),
            pytest.param(
                500,
                {"error": {"message": "Internal error", "type": "server_error"}},
                id="server_error_500",
            ),
            pytest.param(
                503,
                {"error": {"message": "Service unavailable", "type": "server_error"}},
                id="service_unavailable_503",
            ),
        ],
    )
    async def test_openai_error_responses_raise_provider_error(
        self,
        monkeypatch: pytest.MonkeyPatch,
        status_code: int,
        error_body: dict[str, Any],
    ) -> None:
        """OpenAI 各种错误状态码包装为 ProviderError。"""
        monkeypatch.setattr(asyncio, "sleep", _no_sleep)

        with respx.mock:
            respx.post(_DEEPSEEK_URL).mock(
                return_value=httpx.Response(status_code, json=error_body)
            )
            provider = OpenAICompatProvider(_provider_config())
            with pytest.raises(ProviderError, match="OpenAI 兼容"):
                await _collect(
                    provider.chat([Message(role="user", content="hi")], stream=False)
                )

    @pytest.mark.parametrize(
        "status_code,error_type",
        [
            pytest.param(429, "rate_limit_error", id="rate_limit"),
            pytest.param(529, "overloaded_error", id="overloaded"),
            pytest.param(500, "api_error", id="server_error"),
        ],
    )
    async def test_anthropic_error_responses_raise_provider_error(
        self,
        monkeypatch: pytest.MonkeyPatch,
        status_code: int,
        error_type: str,
    ) -> None:
        """Anthropic 各种错误类型包装为 ProviderError。"""
        monkeypatch.setattr(asyncio, "sleep", _no_sleep)

        with respx.mock:
            respx.post(_ANTHROPIC_URL).mock(
                return_value=httpx.Response(
                    status_code,
                    json={
                        "type": "error",
                        "error": {"type": error_type, "message": "Error occurred"},
                    },
                )
            )
            provider = AnthropicProvider(_anthropic_config())
            with pytest.raises(ProviderError, match="Anthropic"):
                await _collect(
                    provider.chat([Message(role="user", content="hi")], stream=False)
                )

    async def test_openai_api_error_without_stream_options(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """非流式请求 APIError 不走 stream_options 回退（覆盖 172-173）。"""
        monkeypatch.setattr(asyncio, "sleep", _no_sleep)

        with respx.mock:
            respx.post(_DEEPSEEK_URL).mock(
                return_value=httpx.Response(
                    401,
                    json={
                        "error": {
                            "message": "Invalid API key",
                            "type": "authentication_error",
                        }
                    },
                )
            )
            provider = OpenAICompatProvider(_provider_config())
            with pytest.raises(ProviderError, match="OpenAI 兼容"):
                await _collect(
                    provider.chat([Message(role="user", content="hi")], stream=False)
                )
            # 401 不可重试，只调用 1 次
            assert respx.calls.call_count == 1


# ============================================================================
# TestMalformedSSE：畸形 SSE 数据处理
# ============================================================================


class _ErrorStreamResponse:
    """模拟流式响应，迭代中抛出 openai.APIError。"""

    def __aiter__(self) -> _ErrorStreamResponse:
        return self

    async def __anext__(self) -> Any:
        raise openai.APIError(
            message="stream error during iteration",
            request=None,
            body=None,
        )


class _AnthropicErrorStreamResponse:
    """模拟 Anthropic 流式响应，迭代中抛出 anthropic.APIError。"""

    def __aiter__(self) -> _AnthropicErrorStreamResponse:
        return self

    async def __anext__(self) -> Any:
        raise anthropic.APIError(
            message="stream error during iteration",
            request=None,
            body=None,
        )


class TestMalformedSSE:
    """覆盖畸形 SSE 数据处理（adversarial）。"""

    async def test_openai_malformed_sse_handled_gracefully(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """OpenAI 畸形 SSE 数据被优雅处理，不抛出异常（adversarial）。"""
        monkeypatch.setattr(asyncio, "sleep", _no_sleep)

        with respx.mock:
            # 返回非 SSE 格式的响应体
            respx.post(_DEEPSEEK_URL).mock(
                return_value=httpx.Response(
                    200,
                    content=b"this is not valid SSE data\n",
                    headers={"content-type": "text/event-stream"},
                )
            )
            provider = OpenAICompatProvider(_provider_config())
            # 畸形 SSE 数据不导致崩溃，流式迭代正常结束（可能无事件）
            events = await _collect(provider.chat([Message(role="user", content="hi")]))
            # 无 ProviderError 抛出即通过；事件列表可能为空
            assert isinstance(events, list)

    async def test_openai_stream_api_error_during_iteration(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """OpenAI 流式迭代中 APIError → ProviderError（覆盖 313-315）。"""
        provider = OpenAICompatProvider(_provider_config())

        async def _mock_create(**kwargs: Any) -> Any:
            return _ErrorStreamResponse()

        monkeypatch.setattr(provider, "_create_completion", _mock_create)

        with pytest.raises(ProviderError, match="流式解析失败"):
            await _collect(provider.chat([Message(role="user", content="hi")]))

    async def test_anthropic_malformed_sse_handled_gracefully(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Anthropic 畸形 SSE 数据被优雅处理，不抛出异常（adversarial）。"""
        monkeypatch.setattr(asyncio, "sleep", _no_sleep)

        with respx.mock:
            respx.post(_ANTHROPIC_URL).mock(
                return_value=httpx.Response(
                    200,
                    content=b"invalid sse data without proper format\n",
                    headers={"content-type": "text/event-stream"},
                )
            )
            provider = AnthropicProvider(_anthropic_config())
            # 畸形 SSE 数据不导致崩溃，流式迭代正常结束（可能无事件）
            events = await _collect(provider.chat([Message(role="user", content="hi")]))
            # 无 ProviderError 抛出即通过；事件列表可能为空
            assert isinstance(events, list)

    async def test_anthropic_stream_api_error_during_iteration(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Anthropic 流式迭代中 APIError → ProviderError（覆盖 299-301）。"""
        provider = AnthropicProvider(_anthropic_config())

        async def _mock_create(**kwargs: Any) -> Any:
            return _AnthropicErrorStreamResponse()

        monkeypatch.setattr(provider, "_create_message", _mock_create)

        with pytest.raises(ProviderError, match="流式解析失败"):
            await _collect(provider.chat([Message(role="user", content="hi")]))


# ============================================================================
# TestAnthropicStreamingEvents：Anthropic 流式事件专项测试
# ============================================================================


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


class TestAnthropicNonStreamBlocks:
    """覆盖 Anthropic 非流式 content blocks 解析（lines 314-335）。"""

    async def test_non_stream_thinking_block(self) -> None:
        """Anthropic 非流式 thinking block → ThinkingDelta（覆盖 316-317）。"""
        resp = {
            "id": "msg_1",
            "type": "message",
            "role": "assistant",
            "content": [
                {"type": "thinking", "thinking": "让我想想..."},
                {"type": "text", "text": "答案是 42"},
            ],
            "model": "claude-3",
            "stop_reason": "end_turn",
            "usage": {"input_tokens": 5, "output_tokens": 10},
        }
        with respx.mock:
            respx.post(_ANTHROPIC_URL).mock(return_value=_json_response(resp))
            provider = AnthropicProvider(_anthropic_config())
            events = await _collect(
                provider.chat([Message(role="user", content="hi")], stream=False)
            )
        thinking_events = [e for e in events if isinstance(e, ThinkingDelta)]
        assert len(thinking_events) == 1
        assert thinking_events[0].text == "让我想想..."
        text_events = [e for e in events if isinstance(e, TextDelta)]
        assert len(text_events) == 1
        assert text_events[0].text == "答案是 42"

    async def test_non_stream_tool_use_block(self) -> None:
        """Anthropic 非流式 tool_use block → ToolCall（覆盖 318-335）。"""
        resp = {
            "id": "msg_1",
            "type": "message",
            "role": "assistant",
            "content": [
                {
                    "type": "tool_use",
                    "id": "toolu_1",
                    "name": "search",
                    "input": {"q": "test"},
                }
            ],
            "model": "claude-3",
            "stop_reason": "tool_use",
            "usage": {"input_tokens": 5, "output_tokens": 10},
        }
        with respx.mock:
            respx.post(_ANTHROPIC_URL).mock(return_value=_json_response(resp))
            provider = AnthropicProvider(_anthropic_config())
            events = await _collect(
                provider.chat([Message(role="user", content="hi")], stream=False)
            )
        tool_calls = [e for e in events if isinstance(e, ToolCall)]
        assert len(tool_calls) == 1
        assert tool_calls[0].id == "toolu_1"
        assert tool_calls[0].name == "search"
        assert tool_calls[0].arguments == {"q": "test"}

    async def test_non_stream_tool_use_string_input_repaired(self) -> None:
        """Anthropic 非流式 tool_use input 为字符串时尝试修复（覆盖 322-330）。"""
        resp = {
            "id": "msg_1",
            "type": "message",
            "role": "assistant",
            "content": [
                {
                    "type": "tool_use",
                    "id": "toolu_1",
                    "name": "search",
                    "input": '{"q": "test",}',
                }
            ],
            "model": "claude-3",
            "stop_reason": "tool_use",
            "usage": {"input_tokens": 5, "output_tokens": 10},
        }
        with respx.mock:
            respx.post(_ANTHROPIC_URL).mock(return_value=_json_response(resp))
            provider = AnthropicProvider(_anthropic_config())
            events = await _collect(
                provider.chat([Message(role="user", content="hi")], stream=False)
            )
        tool_calls = [e for e in events if isinstance(e, ToolCall)]
        assert len(tool_calls) == 1
        # 字符串 input 被 repair_json 修复
        assert tool_calls[0].arguments == {"q": "test"}

    async def test_non_stream_tool_use_invalid_string_input(self) -> None:
        """Anthropic 非流式 tool_use input 为无效字符串 → 空 dict（覆盖 329-330）。"""
        resp = {
            "id": "msg_1",
            "type": "message",
            "role": "assistant",
            "content": [
                {
                    "type": "tool_use",
                    "id": "toolu_1",
                    "name": "bad",
                    "input": "<<<invalid>>>",
                }
            ],
            "model": "claude-3",
            "stop_reason": "tool_use",
            "usage": {"input_tokens": 5, "output_tokens": 10},
        }
        with respx.mock:
            respx.post(_ANTHROPIC_URL).mock(return_value=_json_response(resp))
            provider = AnthropicProvider(_anthropic_config())
            events = await _collect(
                provider.chat([Message(role="user", content="hi")], stream=False)
            )
        tool_calls = [e for e in events if isinstance(e, ToolCall)]
        assert len(tool_calls) == 1
        assert tool_calls[0].arguments == {}

    async def test_non_stream_mixed_blocks(self) -> None:
        """Anthropic 非流式混合 blocks：thinking + text + tool_use。"""
        resp = {
            "id": "msg_1",
            "type": "message",
            "role": "assistant",
            "content": [
                {"type": "thinking", "thinking": "分析中..."},
                {"type": "text", "text": "执行搜索"},
                {
                    "type": "tool_use",
                    "id": "toolu_1",
                    "name": "search",
                    "input": {"q": "test"},
                },
            ],
            "model": "claude-3",
            "stop_reason": "tool_use",
            "usage": {"input_tokens": 5, "output_tokens": 15},
        }
        with respx.mock:
            respx.post(_ANTHROPIC_URL).mock(return_value=_json_response(resp))
            provider = AnthropicProvider(_anthropic_config())
            events = await _collect(
                provider.chat([Message(role="user", content="hi")], stream=False)
            )
        assert isinstance(events[0], Usage)
        assert isinstance(events[1], ThinkingDelta)
        assert isinstance(events[2], TextDelta)
        assert isinstance(events[3], ToolCall)
        assert isinstance(events[-1], Done)


# ============================================================================
# TestOpenAIStreamingEdgeCases：OpenAI 流式边界用例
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
