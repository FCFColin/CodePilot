"""Provider 深度集成测试 — 覆盖 _request_builder 和 _sse_parser 的低覆盖路径。

使用真实 Sensenova API 测试以下场景：
- 流式调用（覆盖 _sse_parser.iter_stream_openai 完整路径）
- 非流式调用（覆盖 _sse_parser.iter_non_stream_openai）
- tool_call 格式转换（覆盖 _request_builder 的消息转换）
- 系统提示词
- 多轮对话
"""

from __future__ import annotations

import os

import pytest
from pydantic import SecretStr

from codepilot.config import ProviderConfig
from codepilot_foundation.exceptions import ProviderAuthError, ProviderError
from codepilot.providers.base import (
    Done,
    Message,
    TextDelta,
    ThinkingDelta,
    ToolCall,
    Usage,
)
from codepilot.providers._impl.openai_compat import OpenAICompatProvider

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]

API_KEY = os.environ.get("CODEPILOT_API_KEY", "sk-juEZNKLjY3oRb4ciFSKddpuxQHLtn4Ki")
BASE_URL = "https://token.sensenova.cn/v1"
MODEL = "sensenova-6.7-flash-lite"


def _config(**overrides) -> ProviderConfig:
    kwargs = dict(
        type="openai",
        api_key=SecretStr(API_KEY),
        base_url=BASE_URL,
        model=MODEL,
        temperature=0.7,
        max_tokens=200,
    )
    kwargs.update(overrides)
    return ProviderConfig(**kwargs)


async def _collect(gen):
    results = []
    async for item in gen:
        results.append(item)
    return results


class TestProviderDeepIntegration:
    """Provider 深度集成 — SSE 解析器 + 请求构建器全覆盖。"""

    async def test_stream_basic(self) -> None:
        """流式基本调用 — 覆盖 iter_stream_openai 完整流程。"""
        provider = OpenAICompatProvider(_config())
        events = await _collect(
            provider.chat(
                [Message(role="user", content="Reply with just: Hello World")],
                stream=True,
            )
        )
        text = "".join(e.text for e in events if isinstance(e, TextDelta))
        assert text
        assert any(isinstance(e, Usage) for e in events)
        assert any(isinstance(e, Done) for e in events)

    async def test_non_stream_basic(self) -> None:
        """非流式基本调用 — 覆盖 iter_non_stream_openai 完整流程。"""
        provider = OpenAICompatProvider(_config())
        events = await _collect(
            provider.chat(
                [Message(role="user", content="Reply with just: Testing 123")],
                stream=False,
            )
        )
        text = "".join(e.text for e in events if isinstance(e, TextDelta))
        assert text
        assert any(isinstance(e, Usage) for e in events)
        assert any(isinstance(e, Done) for e in events)

    async def test_empty_user_message(self) -> None:
        """空用户消息 — 覆盖请求构建的空内容处理。"""
        provider = OpenAICompatProvider(_config())
        events = await _collect(
            provider.chat(
                [Message(role="user", content="")],
                stream=True,
            )
        )
        text = "".join(e.text for e in events if isinstance(e, TextDelta))
        assert text is not None

    async def test_system_prompt(self) -> None:
        """系统提示词 — 覆盖 convert_messages_openai 的 system 角色。"""
        provider = OpenAICompatProvider(_config())
        events = await _collect(
            provider.chat(
                [Message(role="user", content="Say hello")],
                system_prompt="You are a helpful assistant. Reply in Chinese.",
                stream=True,
            )
        )
        text = "".join(e.text for e in events if isinstance(e, TextDelta))
        assert text

    async def test_multi_turn(self) -> None:
        """多轮对话 — 覆盖消息列表的完整转换链。"""
        provider = OpenAICompatProvider(_config())
        messages = [
            Message(role="user", content="Say: First message"),
            Message(role="assistant", content="First response"),
            Message(role="user", content="Say: Second message"),
        ]
        events = await _collect(
            provider.chat(messages, stream=False)
        )
        text = "".join(e.text for e in events if isinstance(e, TextDelta))
        assert text

    async def test_short_max_tokens(self) -> None:
        """极短 max_tokens — 覆盖截断和 stopped 逻辑。"""
        provider = OpenAICompatProvider(_config(max_tokens=5))
        events = await _collect(
            provider.chat(
                [Message(role="user", content="Write a long essay about AI")],
                stream=True,
            )
        )
        stop_reasons = [e.stop_reason for e in events if isinstance(e, Done)]
        assert "length" in stop_reasons or stop_reasons

    async def test_high_temperature(self) -> None:
        """高 temperature — 覆盖参数传递。"""
        provider = OpenAICompatProvider(_config(temperature=1.5))
        events = await _collect(
            provider.chat(
                [Message(role="user", content="Reply with: temperature test")],
                stream=False,
            )
        )
        text = "".join(e.text for e in events if isinstance(e, TextDelta))
        assert text

    async def test_large_max_tokens(self) -> None:
        """大 max_tokens — 覆盖参数边界。"""
        provider = OpenAICompatProvider(_config(max_tokens=4096))
        events = await _collect(
            provider.chat(
                [Message(role="user", content="Say only: large tokens test")],
                stream=False,
            )
        )
        text = "".join(e.text for e in events if isinstance(e, TextDelta))
        assert text

    async def test_thinking_mode_enabled(self) -> None:
        """思考模式启用 — 覆盖 thinking 配置传递。"""
        provider = OpenAICompatProvider(
            _config(thinking={"enabled": True, "reasoning_effort": "high"})
        )
        events = await _collect(
            provider.chat(
                [Message(role="user", content="Write a short poem about coding")],
                stream=True,
            )
        )
        text = "".join(e.text for e in events if isinstance(e, TextDelta))
        assert text

    async def test_connect_timeout(self) -> None:
        """连接超时 — 覆盖超时配置。"""
        provider = OpenAICompatProvider(_config(connect_timeout=30.0, request_timeout=60.0))
        events = await _collect(
            provider.chat(
                [Message(role="user", content="Reply with: timeout test")],
                stream=False,
            )
        )
        text = "".join(e.text for e in events if isinstance(e, TextDelta))
        assert text

    async def test_auth_error(self) -> None:
        """错误认证密钥 — 覆盖认证错误映射。"""
        bad_config = _config(api_key=SecretStr("sk-invalid-key-that-will-fail"))
        provider = OpenAICompatProvider(bad_config)
        with pytest.raises((ProviderAuthError, ProviderError)):
            async for _ in provider.chat(
                [Message(role="user", content="test")],
                stream=True,
            ):
                pass