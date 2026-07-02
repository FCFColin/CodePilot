"""Token 计数相关单元测试。

覆盖：
- TokenCounter：tiktoken 精确计数、回退估算、LRU 缓存、各种 content 类型
- content 为 list（content blocks）时的 token 计数
"""

from __future__ import annotations

from typing import Any

from codepilot.context.token_counter import TokenCounter
from codepilot.providers.base import Message


# ============================================================================
# TestTokenCounter
# ============================================================================


class TestTokenCounter:
    """TokenCounter 测试。"""

    def test_tiktoken_exact_count(self) -> None:
        """tiktoken 可用时精确计数。"""
        counter = TokenCounter()
        assert counter._encoder is not None
        count = counter.count_text("hello world")
        assert count == 2

    def test_fallback_estimation(self) -> None:
        """tiktoken 不可用时回退到字符数估算。"""
        counter = TokenCounter()
        counter._encoder = None
        text = "This is a sample English text for testing."
        estimated = counter.count_text(text)
        assert isinstance(estimated, int)
        assert estimated > 0

    def test_fallback_error_within_30_percent(self) -> None:
        """回退模式误差不超过 30%。"""
        text = (
            "the cat sat on the mat and the dog ran to the park. "
            "The quick brown fox jumps over the lazy dog. "
            "It is a good day for testing."
        )
        precise_counter = TokenCounter()
        assert precise_counter._encoder is not None
        precise = precise_counter.count_text(text)

        fallback_counter = TokenCounter()
        fallback_counter._encoder = None
        estimated = fallback_counter.count_text(text)

        error_ratio = abs(estimated - precise) / precise
        assert error_ratio <= 0.30, (
            f"回退误差 {error_ratio:.2%} 超过 30%（精确={precise}, 估算={estimated}）"
        )

    def test_cache_hit_rate(self) -> None:
        """相同文本第二次计数应命中缓存。"""
        counter = TokenCounter()
        text = "缓存测试文本内容 " * 10
        count1 = counter.count_text(text)
        assert len(counter._cache) == 1
        count2 = counter.count_text(text)
        assert count1 == count2
        assert len(counter._cache) == 1

    def test_string_content(self) -> None:
        """count_tokens 支持 str 内容。"""
        counter = TokenCounter()
        count = counter.count_tokens("你好世界 hello")
        assert count == counter.count_text("你好世界 hello")
        assert count > 0

    def test_list_content(self) -> None:
        """count_tokens 支持 list 内容（content blocks）。"""
        counter = TokenCounter()
        content: list[Any] = [
            {"type": "text", "text": "第一段文本"},
            {"type": "text", "text": "第二段文本"},
        ]
        count = counter.count_tokens(content)
        assert count > 0
        single_count = counter.count_tokens([{"type": "text", "text": "第一段文本"}])
        assert count > single_count

    def test_dict_content(self) -> None:
        """count_tokens 支持 dict 内容（消息）。"""
        counter = TokenCounter()
        content: dict[str, Any] = {
            "role": "user",
            "content": "测试 dict 消息",
        }
        count = counter.count_tokens(content)
        assert count > 0
        assert count == counter.count_message(content)

    def test_empty_text(self) -> None:
        """空文本计数为 0。"""
        counter = TokenCounter()
        assert counter.count_text("") == 0

    def test_count_messages_list(self) -> None:
        """消息列表总计数等于各消息计数之和。"""
        counter = TokenCounter()
        messages: list[Message] = [
            Message(role="user", content="你好"),
            Message(role="assistant", content="你好，有什么可以帮你？"),
        ]
        total = counter.count_messages(messages)
        expected = sum(counter.count_message(m) for m in messages)
        assert total == expected


# ============================================================================
# TestTokenCounterListContent：content 为 list 时的 token 计数测试
# ============================================================================


class TestTokenCounterListContent:
    """content 为 list（content blocks）时的 token 计数测试。"""

    def test_text_block_counting(self) -> None:
        """type="text" block：计算 text 字段的 token。"""
        counter = TokenCounter()
        msg: dict = {
            "role": "assistant",
            "content": [
                {"type": "text", "text": "Hello world"},
            ],
        }
        count = counter.count_message(msg)
        assert count > 0
        assert count > 4

    def test_tool_use_block_counting(self) -> None:
        """type="tool_use" block：计算 name + input 的 token。"""
        counter = TokenCounter()
        msg: dict = {
            "role": "assistant",
            "content": [
                {
                    "type": "tool_use",
                    "name": "read_file",
                    "input": {"path": "/tmp/a.py"},
                },
            ],
        }
        count = counter.count_message(msg)
        assert count > 0
        text_only_msg: dict = {
            "role": "assistant",
            "content": [{"type": "text", "text": "read_file"}],
        }
        assert count > counter.count_message(text_only_msg)

    def test_tool_result_block_str_content(self) -> None:
        """type="tool_result" block：content 为 str 时计算 token。"""
        counter = TokenCounter()
        msg: dict = {
            "role": "user",
            "content": [
                {"type": "tool_result", "content": "file content here"},
            ],
        }
        count = counter.count_message(msg)
        assert count > 0

    def test_tool_result_block_list_content(self) -> None:
        """type="tool_result" block：content 为 list 时递归计算 token。"""
        counter = TokenCounter()
        msg: dict = {
            "role": "user",
            "content": [
                {
                    "type": "tool_result",
                    "content": [
                        {"type": "text", "text": "line 1 output"},
                        {"type": "text", "text": "line 2 output"},
                    ],
                },
            ],
        }
        count = counter.count_message(msg)
        assert count > 0
        single_msg: dict = {
            "role": "user",
            "content": [
                {
                    "type": "tool_result",
                    "content": [{"type": "text", "text": "line 1 output"}],
                },
            ],
        }
        assert count > counter.count_message(single_msg)

    def test_thinking_block_counting(self) -> None:
        """type="thinking" block：计算 thinking 字段的 token。"""
        counter = TokenCounter()
        msg: dict = {
            "role": "assistant",
            "content": [
                {"type": "thinking", "thinking": "Let me think about this problem..."},
            ],
        }
        count = counter.count_message(msg)
        assert count > 0

    def test_mixed_blocks_counting(self) -> None:
        """混合多种 content block 类型时正确计数。"""
        counter = TokenCounter()
        msg: dict = {
            "role": "assistant",
            "content": [
                {"type": "thinking", "thinking": "思考中..."},
                {"type": "text", "text": "这是回答"},
                {"type": "tool_use", "name": "read_file", "input": {"path": "a.py"}},
            ],
        }
        count = counter.count_message(msg)
        assert count > 0
        text_only: dict = {
            "role": "assistant",
            "content": [{"type": "text", "text": "这是回答"}],
        }
        assert count > counter.count_message(text_only)

    def test_count_message_tokens_function(self) -> None:
        """模块级 count_message_tokens 函数正确处理各种 content block。"""
        from codepilot.context.token_counter import count_message_tokens

        msg: dict = {
            "role": "assistant",
            "content": [
                {"type": "text", "text": "Hello"},
                {"type": "tool_use", "name": "search", "input": {"q": "test"}},
            ],
        }
        count = count_message_tokens(msg)
        assert count > 0
        str_msg: dict = {"role": "user", "content": "Hello world"}
        assert count_message_tokens(str_msg) > 0

    def test_count_messages_tokens_function(self) -> None:
        """模块级 count_messages_tokens 函数正确计算消息列表。"""
        from codepilot.context.token_counter import (
            count_message_tokens,
            count_messages_tokens,
        )

        messages = [
            {"role": "user", "content": "Hello"},
            {"role": "assistant", "content": [{"type": "text", "text": "Hi there"}]},
        ]
        total = count_messages_tokens(messages)
        assert total > 0
        expected = sum(count_message_tokens(m) for m in messages)
        assert total == expected
