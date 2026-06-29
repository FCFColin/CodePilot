"""Shared helpers and constants for provider tests.

Extracted from test_providers.py.
"""

from __future__ import annotations

import asyncio
import json
from typing import Any

import httpx
from pydantic import SecretStr

from codepilot.config import ProviderConfig
from codepilot.providers.base import (
    Done,
    TextDelta,
    ThinkingDelta,
    ToolCall,
    Usage,
)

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


class _SlowStreamResponse:
    """模拟慢速 OpenAI 流式响应，__anext__ 中 sleep 模拟 stall。"""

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


# 导出所有名称（含下划线前缀的辅助函数和常量）
__all__ = [
    # URL constants
    "_DEEPSEEK_URL",
    "_ANTHROPIC_URL",
    # Config helpers
    "_deepseek_config",
    "_provider_config",
    "_anthropic_config",
    # SSE helpers
    "_openai_sse",
    "_anthropic_sse",
    "_collect",
    "_sse_response",
    "_json_response",
    "_no_sleep",
    # Stream chunks
    "_DS_TEXT_CHUNKS",
    "_DS_THINKING_CHUNKS",
    "_DS_TOOL_CALL_CHUNKS",
    "_DS_TEXT_CHECKS",
    "_DS_THINKING_CHECKS",
    "_DS_TOOL_CALL_CHECKS",
    "_ANT_TEXT_EVENTS",
    "_ANT_THINKING_EVENTS",
    "_ANT_TOOL_CALL_EVENTS",
    "_ANT_TEXT_CHECKS",
    "_ANT_THINKING_CHECKS",
    "_ANT_TOOL_CALL_CHECKS",
    # Assertion helpers
    "_assert_events",
    # Mock classes
    "_MockStreamChunk",
    "_MockStreamDelta",
    "_MockStreamChoice",
    "_MockStreamResponse",
    "_mock_stream_response",
    "_MockNonStreamMessage",
    "_MockNonStreamChoice",
    "_MockUsage",
    "_MockNonStreamResponse",
    # Slow stream mocks
    "_SlowStreamResponse",
    "_SlowAnthropicStreamResponse",
]
