"""SenseNova 特有边界情况的单元测试。

覆盖 SSE 解析、消息格式化等方面的 SenseNova 兼容性行为。
这些测试使用 respx mock，不需要真实 API Key。
"""

from __future__ import annotations

import json

from pydantic import SecretStr
import pytest
import respx

from codepilot.config import ProviderConfig
from codepilot.providers.base import (
    Done,
    Message,
    TextDelta,
    ThinkingDelta,
)
from codepilot.providers._impl.openai_compat import OpenAICompatProvider
from tests.unit.providers._helpers import *  # noqa: F403

_SENSENOVA_URL = "https://token.sensenova.cn/v1/chat/completions"


def _sensenova_config() -> ProviderConfig:
    """构造测试用 SenseNova ProviderConfig。"""
    return ProviderConfig(
        type="openai",
        api_key=SecretStr("sk-test-sensenova"),
        base_url="https://token.sensenova.cn/v1",
        model="sensenova-6.7-flash-lite",
        temperature=0.7,
        max_tokens=200,
    )


class TestSSEParsingReasoningField:
    """SenseNova 使用 reasoning 字段而非 reasoning_content 的兼容性。"""

    async def test_reasoning_field_non_stream(self) -> None:
        """非流式响应中含 reasoning 字段应解析为 ThinkingDelta + content 为 TextDelta。"""
        body = {
            "id": "chatcmpl-123",
            "object": "chat.completion",
            "created": 1700000000,
            "model": "sensenova-6.7-flash-lite",
            "choices": [{
                "index": 0,
                "message": {
                    "role": "assistant",
                    "content": "The answer is 4.",
                    "reasoning": "First, 2+2 equals 4. Then...",
                },
                "finish_reason": "stop",
            }],
            "usage": {"prompt_tokens": 10, "completion_tokens": 8, "total_tokens": 18},
        }
        with respx.mock:
            respx.post(_SENSENOVA_URL).mock(return_value=_json_response(body))
            provider = OpenAICompatProvider(_sensenova_config())
            events = await _collect(provider.chat(
                [Message(role="user", content="What is 2+2?")],
                stream=False,
            ))

        thinking = [e for e in events if isinstance(e, ThinkingDelta)]
        text = [e for e in events if isinstance(e, TextDelta)]
        assert len(thinking) == 1
        assert "First, 2+2 equals 4" in thinking[0].text
        assert len(text) >= 1
        assert "The answer is 4." in "".join(e.text for e in text)

    async def test_reasoning_field_stream(self) -> None:
        """流式响应中含 reasoning 字段应逐步解析为 ThinkingDelta。"""
        chunks = [
            {
                "id": "c1",
                "object": "chat.completion.chunk",
                "choices": [{
                    "index": 0,
                    "delta": {"reasoning": "Thinking step 1..."},
                    "finish_reason": None,
                }],
            },
            {
                "id": "c1",
                "object": "chat.completion.chunk",
                "choices": [{
                    "index": 0,
                    "delta": {"reasoning": "Step 2..."},
                    "finish_reason": None,
                }],
            },
            {
                "id": "c1",
                "object": "chat.completion.chunk",
                "choices": [{
                    "index": 0,
                    "delta": {"content": "Final answer"},
                    "finish_reason": None,
                }],
            },
            {
                "id": "c1",
                "object": "chat.completion.chunk",
                "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
            },
        ]
        with respx.mock:
            respx.post(_SENSENOVA_URL).mock(
                return_value=_sse_response(_openai_sse(chunks))
            )
            provider = OpenAICompatProvider(_sensenova_config())
            events = await _collect(provider.chat(
                [Message(role="user", content="What is 2+2?")],
                stream=True,
            ))

        thinking_events = [e for e in events if isinstance(e, ThinkingDelta)]
        text_events = [e for e in events if isinstance(e, TextDelta)]
        assert len(thinking_events) == 2, f"应有 2 个 thinking delta, 实际: {len(thinking_events)}"
        assert len(text_events) >= 1, f"应有 text delta, 实际: {len(text_events)}"

    async def test_only_reasoning_no_content_non_stream(self) -> None:
        """边界：非流式响应仅有 reasoning 无 content（如 max_tokens 不够）。"""
        body = {
            "id": "chatcmpl-123",
            "object": "chat.completion",
            "created": 1700000000,
            "model": "sensenova-6.7-flash-lite",
            "choices": [{
                "index": 0,
                "message": {
                    "role": "assistant",
                    "content": None,
                    "reasoning": "First, 2+2 equals 4. Wait, that's...",
                },
                "finish_reason": "length",
            }],
            "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15},
        }
        with respx.mock:
            respx.post(_SENSENOVA_URL).mock(return_value=_json_response(body))
            provider = OpenAICompatProvider(_sensenova_config())
            events = await _collect(provider.chat(
                [Message(role="user", content="2+2?")],
                stream=False,
            ))

        thinking = [e for e in events if isinstance(e, ThinkingDelta)]
        text = [e for e in events if isinstance(e, TextDelta)]
        assert len(thinking) == 1, "应有 thinking delta"
        # content 为 None 被转为空串；finish_reason=length 会追加截断提示
        actual_text = "".join(e.text for e in text)
        assert "truncated" in actual_text or actual_text == "", (
            f"content 应为空或截断提示，实际: {actual_text!r}"
        )
        done = [e for e in events if isinstance(e, Done)]
        assert len(done) == 1
        assert done[0].stop_reason == "length"

    async def test_reasoning_in_stream_chunk_no_content(self) -> None:
        """边界：流式 chunk 中有 reasoning 且 content 为 null。"""
        chunks = [
            {
                "id": "c1",
                "object": "chat.completion.chunk",
                "choices": [{
                    "index": 0,
                    "delta": {"reasoning": "Thinking step 1..."},
                    "finish_reason": None,
                }],
            },
            {
                "id": "c1",
                "object": "chat.completion.chunk",
                "choices": [{
                    "index": 0,
                    "delta": {"reasoning": "Step 2..."},
                    "finish_reason": None,
                }],
            },
            {
                "id": "c1",
                "object": "chat.completion.chunk",
                "choices": [{
                    "index": 0,
                    "delta": {"role": "assistant", "content": None},
                    "finish_reason": None,
                }],
            },
            {
                "id": "c1",
                "object": "chat.completion.chunk",
                "choices": [{
                    "index": 0,
                    "delta": {"content": "Final answer: 4"},
                    "finish_reason": None,
                }],
            },
            {
                "id": "c1",
                "object": "chat.completion.chunk",
                "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
            },
        ]
        with respx.mock:
            respx.post(_SENSENOVA_URL).mock(
                return_value=_sse_response(_openai_sse(chunks))
            )
            provider = OpenAICompatProvider(_sensenova_config())
            events = await _collect(provider.chat(
                [Message(role="user", content="Think step by step")],
                stream=True,
            ))

        thinking = [e for e in events if isinstance(e, ThinkingDelta)]
        text = [e for e in events if isinstance(e, TextDelta)]
        assert len(thinking) == 2, f"应有 2 个 thinking delta, 实际: {len(thinking)}"
        assert len(text) >= 1
        assert "Final answer" in "".join(e.text for e in text)


class TestContentEmpty:
    """处理 content 为空/None 的情况。"""

    async def test_content_none_non_stream(self) -> None:
        """非流式响应中 content=None 应被转为空字符串，不抛异常。"""
        body = {
            "id": "chatcmpl-123",
            "object": "chat.completion",
            "created": 1700000000,
            "model": "sensenova-6.7-flash-lite",
            "choices": [{
                "index": 0,
                "message": {
                    "role": "assistant",
                    "content": None,
                },
                "finish_reason": "stop",
            }],
            "usage": {"prompt_tokens": 5, "completion_tokens": 0, "total_tokens": 5},
        }
        with respx.mock:
            respx.post(_SENSENOVA_URL).mock(return_value=_json_response(body))
            provider = OpenAICompatProvider(_sensenova_config())
            events = await _collect(provider.chat(
                [Message(role="user", content="hi")],
                stream=False,
            ))
        done = [e for e in events if isinstance(e, Done)]
        assert len(done) == 1

    async def test_content_none_in_stream_chunk(self) -> None:
        """流式 chunk 中 content=None 不应产生 TextDelta。"""
        chunks = [
            {
                "id": "c1",
                "object": "chat.completion.chunk",
                "choices": [{
                    "index": 0,
                    "delta": {"role": "assistant", "content": None},
                    "finish_reason": None,
                }],
            },
            {
                "id": "c1",
                "object": "chat.completion.chunk",
                "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
            },
        ]
        with respx.mock:
            respx.post(_SENSENOVA_URL).mock(
                return_value=_sse_response(_openai_sse(chunks))
            )
            provider = OpenAICompatProvider(_sensenova_config())
            events = await _collect(provider.chat(
                [Message(role="user", content="hi")],
                stream=True,
            ))
        text = [e for e in events if isinstance(e, TextDelta)]
        assert len(text) == 0, "content=None 不应产生 TextDelta"

    async def test_content_empty_string(self) -> None:
        """content 为空字符串 '' 应正常工作。"""
        body = {
            "id": "chatcmpl-123",
            "object": "chat.completion",
            "created": 1700000000,
            "model": "sensenova-6.7-flash-lite",
            "choices": [{
                "index": 0,
                "message": {
                    "role": "assistant",
                    "content": "",
                },
                "finish_reason": "stop",
            }],
            "usage": {"prompt_tokens": 5, "completion_tokens": 0, "total_tokens": 5},
        }
        with respx.mock:
            respx.post(_SENSENOVA_URL).mock(return_value=_json_response(body))
            provider = OpenAICompatProvider(_sensenova_config())
            events = await _collect(provider.chat(
                [Message(role="user", content="")],
                stream=False,
            ))
        done = [e for e in events if isinstance(e, Done)]
        assert len(done) == 1
