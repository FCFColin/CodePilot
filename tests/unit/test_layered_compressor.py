"""LayeredCompressor 单元测试。

覆盖：
- 阈值触发：40%/60%/75%/88% 各层压缩触发条件
- 信息保留：压缩后系统提示与最近轮次得以保留
- 边界：空消息列表、单条消息、全 system/user 无需压缩
- 多层压缩：大上下文触发多层（observation_masking
  + tool_result_truncation + force_truncation）
- LLM 摘要：Layer 2 有 provider 时触发摘要
- token 缩减：压缩后 after_tokens < before_tokens
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Any

from codepilot.context.layered_compressor import LayeredCompressor
from codepilot.context.token_counter import TokenCounter
from codepilot.providers.base import AgentEvent, TextDelta

# 统一使用 TokenCounter 实例进行 token 计数（M02）
_token_counter = TokenCounter()

# ============================================================================
# 辅助函数
# ============================================================================


def _make_user_assistant_turns(n_turns: int, content_size: int = 5) -> list[dict]:
    """生成 n_turns 轮 user+assistant 对话消息。

    Args:
        n_turns: 对话轮数（每轮含 user + assistant 两条消息）。
        content_size: 每条消息内容重复次数（控制 token 量）。
    """
    messages: list[dict] = []
    for i in range(n_turns):
        messages.append({"role": "user", "content": f"用户消息 {i} " * content_size})
        messages.append(
            {"role": "assistant", "content": f"助手回复 {i} " * content_size}
        )
    return messages


def _make_large_tool_result(n_lines: int = 500) -> str:
    """生成大型工具输出内容（超过 MAX_SINGLE_RESULT_CHARS=8000）。"""
    return "\n".join(
        f"output line {j} with some padding content" for j in range(n_lines)
    )


def _make_messages_with_tool_results(n_turns: int, tool_lines: int = 500) -> list[dict]:
    """生成含大型工具输出的消息列表。"""
    messages: list[dict] = []
    for i in range(n_turns):
        messages.append({"role": "user", "content": f"question {i}"})
        messages.append({"role": "assistant", "content": f"answer {i}"})
        messages.append(
            {"role": "tool", "content": _make_large_tool_result(tool_lines)}
        )
    return messages


class _MockSummaryProvider:
    """测试用 mock provider，返回预设摘要文本。

    用于触发 LayeredCompressor 的 Layer 2（LLM 摘要）。
    """

    def __init__(self, summary: str = "这是对话历史的摘要") -> None:
        self.summary = summary
        self.call_count = 0

    async def chat(
        self,
        messages: list[Any] | None = None,
        tools: list[Any] | None = None,
        **kwargs: Any,
    ) -> AsyncIterator[AgentEvent]:
        self.call_count += 1
        yield TextDelta(text=self.summary)


# ============================================================================
# TestCompressionThresholds
# ============================================================================


class TestCompressionThresholds:
    """压缩阈值触发测试。"""

    async def test_no_compression_below_layer0_threshold(self) -> None:
        """使用率低于 40% 时不触发压缩。"""
        compressor = LayeredCompressor()
        messages = _make_user_assistant_turns(5)
        current_tokens = _token_counter.count_messages(messages)
        # ratio = 0.20 < 0.40
        max_tokens = current_tokens * 5

        compressed, stats = await compressor.compress(
            messages, "system", current_tokens, max_tokens
        )

        assert stats.layers_applied == []
        assert compressed == messages
        assert stats.after_tokens == current_tokens

    async def test_layer0_triggers_at_threshold(self) -> None:
        """使用率达到 40% 时触发 Layer 0（observation_masking）。"""
        compressor = LayeredCompressor()
        messages = _make_user_assistant_turns(5)
        current_tokens = _token_counter.count_messages(messages)
        # ratio = 0.50 >= 0.40，触发 Layer 0
        # Layer 0 后 new_tokens/max_tokens < 0.60，提前返回
        max_tokens = current_tokens * 2

        compressed, stats = await compressor.compress(
            messages, "system", current_tokens, max_tokens
        )

        assert "observation_masking" in stats.layers_applied
        # 无工具消息，Layer 0 不改变内容
        assert compressed == messages

    async def test_layer1_triggers_at_60_percent(self) -> None:
        """使用率达到 60% 时触发 Layer 1（tool_result_truncation）。"""
        compressor = LayeredCompressor()
        messages = _make_user_assistant_turns(5)
        current_tokens = _token_counter.count_messages(messages)
        # ratio = 0.65 >= 0.60，触发 Layer 0 + Layer 1
        # 但无工具消息，两层均不改变内容；new_tokens/max_tokens < 0.75 提前返回
        max_tokens = int(current_tokens / 0.65)

        _, stats = await compressor.compress(
            messages, "system", current_tokens, max_tokens
        )

        assert "observation_masking" in stats.layers_applied
        assert "tool_result_truncation" in stats.layers_applied
        assert "force_truncation" not in stats.layers_applied


# ============================================================================
# TestPreservesKeyInformation
# ============================================================================


class TestPreservesKeyInformation:
    """压缩后关键信息保留测试。"""

    async def test_preserves_recent_turns_after_force_truncation(self) -> None:
        """强制截断后最近的对话轮次被保留。"""
        compressor = LayeredCompressor()
        messages = _make_user_assistant_turns(30, content_size=20)
        current_tokens = _token_counter.count_messages(messages)
        # 高比例触发 force_truncation
        max_tokens = int(current_tokens * 0.35)

        compressed, stats = await compressor.compress(
            messages, "system prompt", current_tokens, max_tokens
        )

        # force_truncation 应被触发
        assert "force_truncation" in stats.layers_applied
        # 最后一条消息应被保留（preserve zone）
        assert len(compressed) > 0
        assert compressed[-1]["content"] == messages[-1]["content"]
        # 压缩后消息数应少于原始
        assert len(compressed) < len(messages)

    async def test_system_prompt_not_in_messages(self) -> None:
        """system_prompt 作为独立参数，不混入消息列表。"""
        compressor = LayeredCompressor()
        messages = [{"role": "user", "content": "hello"}]
        current_tokens = _token_counter.count_messages(messages)
        max_tokens = current_tokens * 2  # ratio = 0.50

        compressed, _ = await compressor.compress(
            messages, "important system prompt", current_tokens, max_tokens
        )

        # system_prompt 不应出现在压缩后的消息中
        for msg in compressed:
            assert msg.get("content") != "important system prompt"


# ============================================================================
# TestBoundaryCases
# ============================================================================


class TestBoundaryCases:
    """边界条件测试。"""

    async def test_empty_message_list(self) -> None:
        """空消息列表不触发压缩，返回空列表。"""
        compressor = LayeredCompressor()
        compressed, stats = await compressor.compress([], "system", 0, 1000)

        assert compressed == []
        assert stats.layers_applied == []
        assert stats.after_tokens == 0

    async def test_single_message_preserved(self) -> None:
        """单条消息在低压缩比下完整保留。"""
        compressor = LayeredCompressor()
        messages = [{"role": "user", "content": "single message"}]
        current_tokens = _token_counter.count_messages(messages)
        # ratio = 0.50，触发 Layer 0 但不改变内容，提前返回
        max_tokens = current_tokens * 2

        compressed, stats = await compressor.compress(
            messages, "system", current_tokens, max_tokens
        )

        assert len(compressed) == 1
        assert compressed[0]["content"] == "single message"
        assert "observation_masking" in stats.layers_applied

    async def test_all_system_user_no_compression(self) -> None:
        """全 system/user 消息且使用率低于阈值时不压缩。"""
        compressor = LayeredCompressor()
        messages = [
            {"role": "system", "content": "system prompt"},
            {"role": "user", "content": "user message 1"},
            {"role": "user", "content": "user message 2"},
        ]
        current_tokens = _token_counter.count_messages(messages)
        # ratio = 0.33 < 0.40
        max_tokens = current_tokens * 3

        compressed, stats = await compressor.compress(
            messages, "system", current_tokens, max_tokens
        )

        assert stats.layers_applied == []
        assert compressed == messages


# ============================================================================
# TestMultipleCompressionLayers
# ============================================================================


class TestMultipleCompressionLayers:
    """多层压缩测试。"""

    async def test_large_context_triggers_multiple_layers(self) -> None:
        """大上下文触发多层压缩（无 provider 时跳过 LLM 摘要）。"""
        compressor = LayeredCompressor()
        messages = _make_user_assistant_turns(50, content_size=20)
        current_tokens = _token_counter.count_messages(messages)
        # ratio 远超 0.88，触发所有层（Layer 2 因无 provider 跳过）
        max_tokens = int(current_tokens * 0.4)

        compressed, stats = await compressor.compress(
            messages, "system", current_tokens, max_tokens, provider=None
        )

        # Layer 0 + Layer 1 + Layer 3 应被触发
        assert "observation_masking" in stats.layers_applied
        assert "tool_result_truncation" in stats.layers_applied
        assert "force_truncation" in stats.layers_applied
        # 无 provider，Layer 2 不触发
        assert "llm_summarization" not in stats.layers_applied
        # 压缩后消息数应少于原始
        assert len(compressed) < len(messages)

    async def test_compression_reduces_token_count(self) -> None:
        """压缩后 token 数减少（大型工具输出被折叠/截断）。"""
        compressor = LayeredCompressor()
        messages = _make_messages_with_tool_results(n_turns=10, tool_lines=500)
        current_tokens = _token_counter.count_messages(messages)
        # ratio = 2.0，触发压缩
        max_tokens = int(current_tokens * 0.5)

        compressed, stats = await compressor.compress(
            messages, "system", current_tokens, max_tokens
        )

        assert stats.before_tokens == current_tokens
        assert stats.after_tokens < stats.before_tokens
        # 压缩后消息数应少于或等于原始
        assert len(compressed) <= len(messages)


# ============================================================================
# TestLLMSummarization
# ============================================================================


class TestLLMSummarization:
    """Layer 2 LLM 摘要测试。"""

    async def test_llm_summarization_with_provider(self) -> None:
        """有 provider 且使用率 >= 75% 时触发 Layer 2 LLM 摘要。"""
        compressor = LayeredCompressor()
        provider = _MockSummaryProvider(summary="对话历史摘要文本")
        messages = _make_user_assistant_turns(50, content_size=20)
        current_tokens = _token_counter.count_messages(messages)
        # ratio = 2.5 >= 0.75，触发 Layer 2
        max_tokens = int(current_tokens * 0.4)

        compressed, stats = await compressor.compress(
            messages, "system prompt", current_tokens, max_tokens, provider=provider
        )

        assert "llm_summarization" in stats.layers_applied
        assert provider.call_count > 0
        # 压缩后应包含带 _compressed 标记的摘要消息
        assert any(m.get("_compressed") for m in compressed)
        # 摘要消息内容应包含 provider 返回的摘要文本
        summary_msgs = [m for m in compressed if m.get("_compressed")]
        assert "对话历史摘要文本" in summary_msgs[0]["content"]

    async def test_llm_summarization_preserves_recent(self) -> None:
        """Layer 2 摘要后保留区（最近轮次）消息逐字保留。"""
        compressor = LayeredCompressor()
        provider = _MockSummaryProvider(summary="摘要")
        messages = _make_user_assistant_turns(30, content_size=10)
        current_tokens = _token_counter.count_messages(messages)
        max_tokens = int(current_tokens * 0.4)

        compressed, _ = await compressor.compress(
            messages, "system", current_tokens, max_tokens, provider=provider
        )

        # 最后一条消息应被保留
        assert compressed[-1]["content"] == messages[-1]["content"]

    async def test_llm_summarization_fallback_on_error(self) -> None:
        """provider.chat 抛异常时，_summarize_batch 回退到简单摘要。"""
        compressor = LayeredCompressor()

        class _ErrorProvider:
            async def chat(self, **kwargs: Any) -> AsyncIterator[AgentEvent]:
                raise RuntimeError("provider unavailable")
                yield  # noqa: F841 - 使函数成为 async generator

        provider = _ErrorProvider()
        messages = _make_user_assistant_turns(50, content_size=20)
        current_tokens = _token_counter.count_messages(messages)
        max_tokens = int(current_tokens * 0.4)

        compressed, stats = await compressor.compress(
            messages, "system", current_tokens, max_tokens, provider=provider
        )

        # Layer 2 仍被触发（异常在 _summarize_batch 内部捕获）
        assert "llm_summarization" in stats.layers_applied
        # 应有摘要消息（回退摘要）
        assert any(m.get("_compressed") for m in compressed)
