"""Token 计数性能基准测试。

企业理由：防止性能回退，量化优化效果。
基准测试需要稳定的运行环境，CI 中可跳过。
"""

import pytest

from codepilot.context.token_counter import TokenCounter


@pytest.fixture
def counter() -> TokenCounter:
    return TokenCounter()


@pytest.fixture
def short_text() -> str:
    return "Hello, world! "


@pytest.fixture
def long_text() -> str:
    return "This is a sample sentence for token counting. " * 100


@pytest.fixture
def very_long_text() -> str:
    return "This is a sample sentence for token counting. " * 1000


def test_count_short_text(benchmark, counter: TokenCounter, short_text: str) -> None:
    """基准：短文本 token 计数。"""
    benchmark(lambda: [counter.count_text(short_text) for _ in range(100)])


def test_count_long_text(benchmark, counter: TokenCounter, long_text: str) -> None:
    """基准：长文本 token 计数。"""
    benchmark(lambda: [counter.count_text(long_text) for _ in range(10)])


def test_count_very_long_text(
    benchmark, counter: TokenCounter, very_long_text: str
) -> None:
    """基准：超长文本 token 计数。"""
    benchmark(counter.count_text, very_long_text)
