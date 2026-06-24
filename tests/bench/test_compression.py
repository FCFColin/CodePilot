"""上下文压缩性能基准测试。"""

from __future__ import annotations

import asyncio
from unittest.mock import AsyncMock, MagicMock

import pytest

from codepilot.context.compressor import ContextCompressor
from codepilot.context.token_counter import TokenCounter


@pytest.fixture
def counter() -> TokenCounter:
    return TokenCounter()


@pytest.fixture
def mock_provider() -> MagicMock:
    provider = MagicMock()
    provider.chat = AsyncMock()
    return provider


@pytest.fixture
def compressor(counter: TokenCounter, mock_provider: MagicMock) -> ContextCompressor:
    return ContextCompressor(
        token_counter=counter,
        provider=mock_provider,
        strategy="truncate",
        save_full_history=False,
    )


def _make_messages(n: int) -> list[dict[str, str]]:
    """生成 n 条测试消息。"""
    return [
        {"role": "user" if i % 2 == 0 else "assistant", "content": f"Message {i} " * 10}
        for i in range(n)
    ]


def test_compress_50_messages(benchmark, compressor: ContextCompressor) -> None:
    """基准：压缩 50 条消息。"""
    messages = _make_messages(50)
    benchmark(lambda: asyncio.run(compressor.compress(messages, max_tokens=2048)))


def test_compress_200_messages(benchmark, compressor: ContextCompressor) -> None:
    """基准：压缩 200 条消息。"""
    messages = _make_messages(200)
    benchmark(lambda: asyncio.run(compressor.compress(messages, max_tokens=2048)))
