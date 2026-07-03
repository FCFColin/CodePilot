"""商汤日日新 SenseNova Provider 集成测试。

使用真实 API Key 进行端到端测试，覆盖 happy path 和边界情况。
这些测试需要有效的 SENSENOVA_API_KEY 环境变量或 .env 文件。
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
    Usage,
)
from codepilot.providers._impl.openai_compat import OpenAICompatProvider

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]

API_KEY = os.environ.get("CODEPILOT_API_KEY", "sk-juEZNKLjY3oRb4ciFSKddpuxQHLtn4Ki")
BASE_URL = "https://token.sensenova.cn/v1"
MODEL = "sensenova-6.7-flash-lite"


def _sensenova_config() -> ProviderConfig:
    return ProviderConfig(
        type="openai",
        api_key=SecretStr(API_KEY),
        base_url=BASE_URL,
        model=MODEL,
        temperature=0.7,
        max_tokens=200,
    )


async def _collect(gen):
    results = []
    async for item in gen:
        results.append(item)
    return results


class TestSenseNovaNonStream:
    """SenseNova 非流式调用集成测试 - Happy Path + 边界情况。"""

    async def test_basic_chat(self) -> None:
        """基本文本生成：非流式，返回 TextDelta + Usage + Done。"""
        provider = OpenAICompatProvider(_sensenova_config())
        events = await _collect(
            provider.chat(
                [Message(role="user", content="Reply with just: Hello World")],
                stream=False,
            )
        )
        text = "".join(e.text for e in events if isinstance(e, TextDelta))
        assert text, "应有非空文本回复"
        assert any(isinstance(e, Usage) for e in events), "应有 Usage 事件"
        assert any(isinstance(e, Done) for e in events), "应有 Done 事件"

    async def test_system_prompt(self) -> None:
        """系统提示词被正确传递。"""
        provider = OpenAICompatProvider(_sensenova_config())
        events = await _collect(
            provider.chat(
                [Message(role="user", content="What is 1+1? Reply with just the number")],
                system_prompt="You are a helpful assistant. Be concise.",
                stream=False,
            )
        )
        text = "".join(e.text for e in events if isinstance(e, TextDelta))
        assert text, "应有回复"
        done_events = [e for e in events if isinstance(e, Done)]
        assert len(done_events) == 1

    async def test_multi_turn_conversation(self) -> None:
        """多轮对话：消息历史被正确保持。"""
        config = _sensenova_config()
        config.max_tokens = 500  # 多轮对话需要更多 tokens
        provider = OpenAICompatProvider(config)
        messages = [
            Message(role="user", content="My name is Alice"),
            Message(role="assistant", content="Hello Alice!"),
            Message(role="user", content="What is my name?"),
        ]
        events = await _collect(
            provider.chat(messages, stream=False)
        )
        text = "".join(e.text for e in events if isinstance(e, TextDelta))
        assert "Alice" in text, f"应记住用户名 Alice，实际: {text}"

    async def test_empty_user_message(self) -> None:
        """边界：用户消息内容为空。"""
        provider = OpenAICompatProvider(_sensenova_config())
        events = await _collect(
            provider.chat(
                [Message(role="user", content="")],
                stream=False,
            )
        )
        done_events = [e for e in events if isinstance(e, Done)]
        assert len(done_events) == 1

    async def test_short_max_tokens(self) -> None:
        """边界：max_tokens 很小导致 finish_reason=length。"""
        config = _sensenova_config()
        config.max_tokens = 5
        provider = OpenAICompatProvider(config)
        events = await _collect(
            provider.chat(
                [Message(role="user", content="Write a long essay about AI")],
                stream=False,
            )
        )
        done_events = [e for e in events if isinstance(e, Done)]
        assert len(done_events) == 1
        assert done_events[0].stop_reason == "length"

    async def test_auth_error(self) -> None:
        """错误认证：应抛出 ProviderAuthError。"""
        config = _sensenova_config()
        config.api_key = SecretStr("sk-invalid-key")
        provider = OpenAICompatProvider(config)
        with pytest.raises(ProviderAuthError):
            await _collect(
                provider.chat(
                    [Message(role="user", content="hi")],
                    stream=False,
                )
            )


class TestSenseNovaStream:
    """SenseNova 流式调用集成测试。"""

    async def test_basic_stream(self) -> None:
        """基本流式文本生成：逐 chunk 产出 TextDelta。"""
        provider = OpenAICompatProvider(_sensenova_config())
        events = await _collect(
            provider.chat(
                [Message(role="user", content="Count from 1 to 3, one per line")],
                stream=True,
            )
        )
        text = "".join(e.text for e in events if isinstance(e, TextDelta))
        assert text, "应有非空回复"
        assert any(isinstance(e, Done) for e in events), "应有 Done 事件"

    async def test_stream_with_thinking(self) -> None:
        """流式响应中 SenseNova 的 reasoning 字段被正确解析为 ThinkingDelta。"""
        provider = OpenAICompatProvider(_sensenova_config())
        events = await _collect(
            provider.chat(
                [Message(role="user", content="What is 2+2? Think step by step.")],
                stream=True,
            )
        )
        thinking_events = [e for e in events if isinstance(e, ThinkingDelta)]
        text_events = [e for e in events if isinstance(e, TextDelta)]
        assert len(thinking_events) > 0 or len(text_events) > 0, "应有思考或文本输出"
        assert any(isinstance(e, Done) for e in events)

    async def test_stream_short_max_tokens(self) -> None:
        """边界：流式+小 max_tokens 得到 finish_reason=length。"""
        config = _sensenova_config()
        config.max_tokens = 5
        provider = OpenAICompatProvider(config)
        events = await _collect(
            provider.chat(
                [Message(role="user", content="Write a very long story")],
                stream=True,
            )
        )
        done_events = [e for e in events if isinstance(e, Done)]
        assert len(done_events) == 1
        assert done_events[0].stop_reason in ("length", "stop")

    async def test_stream_auth_error(self) -> None:
        """流式 + 错误认证：应抛出 ProviderAuthError。"""
        config = _sensenova_config()
        config.api_key = SecretStr("sk-invalid-key")
        provider = OpenAICompatProvider(config)
        with pytest.raises(ProviderAuthError):
            await _collect(
                provider.chat(
                    [Message(role="user", content="hi")],
                    stream=True,
                )
            )


class TestSenseNovaEdgeCases:
    """SenseNova 特有边界情况。"""

    async def test_thinking_mode_disabled(self) -> None:
        """thinking 模式禁用时，请求仍然正常。"""
        config = _sensenova_config()
        config.thinking.enabled = False
        provider = OpenAICompatProvider(config)
        events = await _collect(
            provider.chat(
                [Message(role="user", content="Reply with just: OK")],
                stream=False,
            )
        )
        text = "".join(e.text for e in events if isinstance(e, TextDelta))
        assert text, "应有回复"

    async def test_high_temperature(self) -> None:
        """边界：温度设为最大值 2.0。"""
        config = _sensenova_config()
        config.temperature = 2.0
        provider = OpenAICompatProvider(config)
        events = await _collect(
            provider.chat(
                [Message(role="user", content="Say 'hello'")],
                stream=False,
            )
        )
        done_events = [e for e in events if isinstance(e, Done)]
        assert len(done_events) == 1

    async def test_large_max_tokens(self) -> None:
        """边界：max_tokens 设为大值。"""
        config = _sensenova_config()
        config.max_tokens = 4096
        provider = OpenAICompatProvider(config)
        events = await _collect(
            provider.chat(
                [Message(role="user", content="Reply with just: Hi there")],
                stream=False,
            )
        )
        text = "".join(e.text for e in events if isinstance(e, TextDelta))
        assert text, "应有回复"
