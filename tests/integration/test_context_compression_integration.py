"""上下文压缩集成测试。

验证 ContextManager 与 ContextCompressor 的多轮压缩行为：
- summary 策略：调用 provider 生成结构化摘要
- truncate 策略：直接截断可压缩区
- 压缩后统计信息正确
使用 mock provider 隔离 LLM 调用。
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Any

import pytest

from codepilot.config import ContextConfig
from codepilot.context.compressor import ContextCompressor
from codepilot.context.manager import ContextManager
from codepilot.context.token_counter import TokenCounter
from codepilot.providers.base import Done, Message, TextDelta

# ============================================================================
# Mock Provider：返回固定摘要文本
# ============================================================================


class _MockSummaryProvider:
    """模拟 provider，chat() 返回固定摘要文本。

    用于 summary 策略测试，避免真实 LLM 调用。
    """

    def __init__(
        self,
        summary_text: str = "## CONTEXT\nCompressed summary of conversation",
    ) -> None:
        self.summary_text = summary_text
        self.chat_call_count = 0

    async def chat(
        self,
        messages: list[Any],
        tools: list[dict[str, Any]] | None = None,
        system_prompt: str = "",
        stream: bool = True,
    ) -> AsyncIterator[Any]:
        self.chat_call_count += 1
        yield TextDelta(text=self.summary_text)
        yield Done(stop_reason="end_turn")

    def format_assistant_message(
        self, text: str, tool_calls: list[Any]
    ) -> dict[str, Any]:
        return {"role": "assistant", "content": text}

    def format_tool_result(
        self, role: str, tool_call_id: str, content: str
    ) -> dict[str, Any]:
        return {"role": role, "tool_call_id": tool_call_id, "content": content}


# ============================================================================
# 辅助函数
# ============================================================================


def _make_long_conversation(num_turns: int = 10) -> list[Message]:
    """生成长对话消息列表，每条消息包含重复文本以增加 token 数。"""
    messages: list[Message] = []
    for i in range(num_turns):
        messages.append(Message(role="user", content=f"User message number {i}. " * 20))
        messages.append(
            Message(role="assistant", content=f"Assistant response number {i}. " * 20)
        )
    return messages


def _make_context_manager(
    config: ContextConfig,
    compressor: ContextCompressor | None = None,
) -> ContextManager:
    """创建测试用 ContextManager。"""
    return ContextManager(
        config=config,
        token_counter=TokenCounter(),
        compressor=compressor,
        system_prompt="",
    )


# ============================================================================
# summary 策略集成测试
# ============================================================================


@pytest.mark.integration
class TestSummaryStrategy:
    """summary 压缩策略集成测试。"""

    async def test_summary_on_long_conversation(self) -> None:
        """长对话经 summary 压缩后生成摘要，保留最近轮次。"""
        provider = _MockSummaryProvider(summary_text="## CONTEXT\nKey work done")
        compressor = ContextCompressor(
            provider=provider,
            strategy="summary",
            save_full_history=False,  # 避免写历史文件
        )
        config = ContextConfig(
            max_tokens=500,
            compression_threshold=0.5,
            preserve_recent_turns=2,
        )
        cm = _make_context_manager(config, compressor)

        # 添加 8 轮对话（16 条消息）
        for msg in _make_long_conversation(num_turns=8):
            await cm.add_message_obj(msg)

        before_count = len(cm.messages)
        before_tokens = cm.total_tokens

        # 触发压缩
        await cm.force_compress()

        # 验证 provider 被调用生成摘要
        assert provider.chat_call_count >= 1
        # 验证生成了摘要
        assert cm.compressed_summary != ""
        assert "Key work done" in cm.compressed_summary
        # 验证消息数量减少（保留最近 2 轮）
        assert len(cm.messages) < before_count
        # 验证 token 减少
        assert cm.total_tokens < before_tokens

    async def test_summary_falls_back_to_truncate_without_provider(self) -> None:
        """provider 为 None 时 summary 策略回退到 truncate。"""
        compressor = ContextCompressor(
            provider=None,
            strategy="summary",
            save_full_history=False,
        )
        config = ContextConfig(
            max_tokens=500,
            compression_threshold=0.5,
            preserve_recent_turns=2,
        )
        cm = _make_context_manager(config, compressor)

        for msg in _make_long_conversation(num_turns=8):
            await cm.add_message_obj(msg)

        await cm.force_compress()

        # 回退到 truncate，摘要包含 "truncated"
        assert "truncated" in cm.compressed_summary.lower()

    async def test_summary_preserves_recent_turns(self) -> None:
        """summary 压缩后保留最近 N 轮对话完整不变。"""
        provider = _MockSummaryProvider()
        compressor = ContextCompressor(
            provider=provider,
            strategy="summary",
            save_full_history=False,
        )
        config = ContextConfig(
            max_tokens=3000,
            compression_threshold=0.5,
            preserve_recent_turns=3,
        )
        cm = _make_context_manager(config, compressor)

        messages = _make_long_conversation(num_turns=8)
        for msg in messages:
            await cm.add_message_obj(msg)

        await cm.force_compress()

        # 保留区应包含最后 3 轮（6 条消息：3 user + 3 assistant）
        preserved = cm.messages
        assert len(preserved) == 6
        # 验证保留的是最后 3 轮
        assert "number 5" in preserved[0].content
        assert "number 7" in preserved[-1].content


# ============================================================================
# truncate 策略集成测试
# ============================================================================


@pytest.mark.integration
class TestTruncateStrategy:
    """truncate 压缩策略集成测试。"""

    async def test_truncate_reduces_message_count(self) -> None:
        """truncate 策略减少消息数量并生成截断摘要。"""
        compressor = ContextCompressor(
            provider=None,
            strategy="truncate",
            save_full_history=False,
        )
        config = ContextConfig(
            max_tokens=500,
            compression_threshold=0.5,
            preserve_recent_turns=2,
        )
        cm = _make_context_manager(config, compressor)

        for msg in _make_long_conversation(num_turns=8):
            await cm.add_message_obj(msg)

        before_count = len(cm.messages)
        before_tokens = cm.total_tokens

        await cm.force_compress()

        # 截断摘要
        assert "truncated" in cm.compressed_summary.lower()
        # 消息数量减少
        assert len(cm.messages) < before_count
        # token 减少
        assert cm.total_tokens < before_tokens

    async def test_truncate_no_compression_when_insufficient_messages(self) -> None:
        """消息不足以分割时 truncate 不压缩。"""
        compressor = ContextCompressor(
            provider=None,
            strategy="truncate",
            save_full_history=False,
        )
        config = ContextConfig(
            max_tokens=100000,
            compression_threshold=0.7,
            preserve_recent_turns=4,
        )
        cm = _make_context_manager(config, compressor)

        # 仅 2 条消息，不足以分割（preserve_recent_turns=4）
        await cm.add_message("user", "Hello")
        await cm.add_message("assistant", "Hi")

        stats = await cm.force_compress()

        # 无可压缩内容
        assert stats.strategy == "none"
        assert cm.compressed_summary == ""


# ============================================================================
# 压缩统计集成测试
# ============================================================================


@pytest.mark.integration
class TestCompressionStats:
    """压缩后 ContextManager 统计信息测试。"""

    async def test_stats_reflect_compression_count(self) -> None:
        """压缩后 get_stats 的 compression_count 递增。"""
        compressor = ContextCompressor(
            provider=None,
            strategy="truncate",
            save_full_history=False,
        )
        config = ContextConfig(
            max_tokens=500,
            compression_threshold=0.5,
            preserve_recent_turns=2,
        )
        cm = _make_context_manager(config, compressor)

        # 初始状态
        assert cm.get_stats()["compression_count"] == 0

        # 添加长对话并压缩
        for msg in _make_long_conversation(num_turns=8):
            await cm.add_message_obj(msg)

        await cm.force_compress()
        assert cm.get_stats()["compression_count"] >= 1

        # 再次添加并压缩
        for msg in _make_long_conversation(num_turns=8):
            await cm.add_message_obj(msg)

        await cm.force_compress()
        assert cm.get_stats()["compression_count"] >= 2

    async def test_stats_after_compression_reflect_reduced_tokens(self) -> None:
        """压缩后 total_tokens 和 utilization 下降。"""
        compressor = ContextCompressor(
            provider=None,
            strategy="truncate",
            save_full_history=False,
        )
        config = ContextConfig(
            max_tokens=500,
            compression_threshold=0.5,
            preserve_recent_turns=2,
        )
        cm = _make_context_manager(config, compressor)

        for msg in _make_long_conversation(num_turns=8):
            await cm.add_message_obj(msg)

        before_stats = cm.get_stats()
        await cm.force_compress()
        after_stats = cm.get_stats()

        assert after_stats["total_tokens"] < before_stats["total_tokens"]
        assert after_stats["message_count"] < before_stats["message_count"]
        assert after_stats["compression_count"] > before_stats["compression_count"]

    async def test_maybe_compress_below_threshold_returns_none(self) -> None:
        """未达压缩阈值时 maybe_compress 返回 None。"""
        config = ContextConfig(
            max_tokens=100000,  # 大阈值
            compression_threshold=0.7,
        )
        cm = _make_context_manager(config, compressor=None)

        await cm.add_message("user", "Hello")
        await cm.add_message("assistant", "Hi")

        result = await cm.maybe_compress()
        assert result is None
        assert cm.get_stats()["compression_count"] == 0

    async def test_maybe_compress_above_threshold_triggers(self) -> None:
        """达到压缩阈值时 maybe_compress 自动触发压缩。"""
        compressor = ContextCompressor(
            provider=None,
            strategy="truncate",
            save_full_history=False,
        )
        config = ContextConfig(
            max_tokens=500,
            compression_threshold=0.3,  # 低阈值便于触发
            preserve_recent_turns=2,
        )
        cm = _make_context_manager(config, compressor)

        for msg in _make_long_conversation(num_turns=6):
            await cm.add_message_obj(msg)

        result = await cm.maybe_compress()
        assert result is not None
        assert cm.get_stats()["compression_count"] >= 1
