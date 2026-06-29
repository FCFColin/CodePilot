"""ContextManager 单元测试（扩展覆盖）。

覆盖 manager.py 中未覆盖的关键路径：
- 上下文自动压缩触发
- system_prompt 注入到上下文
- 多轮对话上下文累积
- 空上下文与全 system 消息边界
- token 计数跟踪
"""

from __future__ import annotations

from conftest import _make_context_config

from codepilot.config import ContextConfig
from codepilot.context.compressor import ContextCompressor
from codepilot.context.manager import ContextManager
from codepilot.context.token_counter import TokenCounter

# ============================================================================
# 辅助函数
# ============================================================================


async def _add_turns(manager: ContextManager, n_turns: int) -> None:
    """向 manager 添加 n 轮对话（user + assistant）。"""
    for i in range(n_turns):
        await manager.add_message("user", f"用户消息 {i} " * 20)
        await manager.add_message("assistant", f"助手回复 {i} " * 20)


# ============================================================================
# 测试类
# ============================================================================


class TestContextAutoCompression:
    """上下文自动压缩测试。"""

    async def test_auto_compress_when_exceeding_threshold(self) -> None:
        """超过压缩阈值时自动触发压缩。"""
        counter = TokenCounter()
        compressor = ContextCompressor(
            token_counter=counter,
            strategy="truncate",
            save_full_history=False,
        )
        config = _make_context_config(
            max_tokens=200,
            compression_threshold=0.3,
            critical_threshold=0.9,
            preserve_recent_turns=1,
        )
        manager = ContextManager(config, counter, compressor=compressor)
        # 添加足够消息超过阈值
        await _add_turns(manager, 5)
        before_count = len(manager.messages)
        before_tokens = manager.total_tokens

        stats = await manager.maybe_compress()

        assert stats is not None
        assert stats.messages_compressed > 0
        assert len(manager.messages) < before_count
        assert manager.total_tokens < before_tokens
        assert manager.get_stats()["compression_count"] >= 1

    async def test_no_compress_below_threshold(self) -> None:
        """未达压缩阈值时不触发压缩。"""
        counter = TokenCounter()
        config = _make_context_config(
            max_tokens=100000,
            compression_threshold=0.7,
        )
        manager = ContextManager(config, counter)
        await manager.add_message("user", "你好")
        await manager.add_message("assistant", "你好，有什么可以帮你？")

        stats = await manager.maybe_compress()
        assert stats is None
        assert manager.get_stats()["compression_count"] == 0

    async def test_force_compress_with_no_compressor(self) -> None:
        """无 compressor 时 force_compress 使用内联 truncate 策略。"""
        counter = TokenCounter()
        config = _make_context_config(
            max_tokens=100000,
            preserve_recent_turns=1,
        )
        manager = ContextManager(config, counter, compressor=None)
        await _add_turns(manager, 4)

        stats = await manager.force_compress()
        assert stats is not None
        assert stats.strategy == "truncate"
        assert manager.compressed_summary != ""

    async def test_compress_empty_messages_returns_none_strategy(self) -> None:
        """无消息时压缩返回 strategy=none。"""
        counter = TokenCounter()
        config = _make_context_config()
        manager = ContextManager(config, counter)
        stats = await manager.force_compress()
        assert stats.strategy == "none"
        assert stats.messages_compressed == 0


class TestSystemPromptInjection:
    """system_prompt 注入测试。"""

    async def test_system_prompt_injected_into_context(self) -> None:
        """system_prompt 作为第一条 system 消息注入上下文。"""
        counter = TokenCounter()
        config = _make_context_config()
        config.preserve_system_prompt = True
        manager = ContextManager(config, counter, system_prompt="你是一个助手")
        await manager.add_message("user", "你好")

        context = await manager.get_context()
        # 第一条应为 system 消息
        assert context[0]["role"] == "system"
        assert context[0]["content"] == "你是一个助手"

    async def test_system_prompt_not_injected_when_disabled(self) -> None:
        """preserve_system_prompt=False 时不注入 system 消息。"""
        counter = TokenCounter()
        config = _make_context_config()
        config.preserve_system_prompt = False
        manager = ContextManager(config, counter, system_prompt="你是一个助手")
        await manager.add_message("user", "你好")

        context = await manager.get_context()
        # 不应有 system 消息
        assert all(msg["role"] != "system" for msg in context)

    async def test_system_prompt_tokens_counted(self) -> None:
        """system_prompt 的 token 计入 total_tokens。"""
        counter = TokenCounter()
        config = _make_context_config()
        manager_no_prompt = ContextManager(config, counter, system_prompt="")
        manager_with_prompt = ContextManager(
            config, counter, system_prompt="你是一个编码助手" * 10
        )
        assert manager_with_prompt.total_tokens > manager_no_prompt.total_tokens


class TestMultiTurnAccumulation:
    """多轮对话累积测试。"""

    async def test_context_accumulates_across_turns(self) -> None:
        """多轮对话消息累积在 messages 列表中。"""
        counter = TokenCounter()
        config = _make_context_config(max_tokens=100000)
        manager = ContextManager(config, counter)

        await manager.add_message("user", "第一轮问题")
        await manager.add_message("assistant", "第一轮回答")
        assert len(manager.messages) == 2

        await manager.add_message("user", "第二轮问题")
        await manager.add_message("assistant", "第二轮回答")
        assert len(manager.messages) == 4
        assert manager.messages[2].role == "user"
        assert manager.messages[2].content == "第二轮问题"

    async def test_token_count_increases_with_messages(self) -> None:
        """添加消息后 total_tokens 递增。"""
        counter = TokenCounter()
        config = _make_context_config(max_tokens=100000)
        manager = ContextManager(config, counter)
        initial = manager.total_tokens

        await manager.add_message("user", "测试消息内容")
        after_first = manager.total_tokens
        assert after_first > initial

        await manager.add_message("assistant", "回复内容")
        assert manager.total_tokens > after_first


class TestContextEdgeCases:
    """上下文边界情况测试。"""

    async def test_context_with_no_messages(self) -> None:
        """无消息时 get_context 仅返回 system_prompt（如有）。"""
        counter = TokenCounter()
        config = _make_context_config()
        config.preserve_system_prompt = True
        manager = ContextManager(config, counter, system_prompt="系统提示")
        context = await manager.get_context()
        # 只有 system 消息
        assert len(context) == 1
        assert context[0]["role"] == "system"

    async def test_context_with_no_messages_no_prompt(self) -> None:
        """无消息且无 system_prompt 时 get_context 返回空列表。"""
        counter = TokenCounter()
        config = _make_context_config()
        manager = ContextManager(config, counter, system_prompt="")
        context = await manager.get_context()
        assert context == []

    async def test_context_with_only_system_messages(self) -> None:
        """仅含 system 角色消息时上下文正确返回。"""
        counter = TokenCounter()
        config = _make_context_config(max_tokens=100000)
        config.preserve_system_prompt = False
        manager = ContextManager(config, counter)
        await manager.add_message("system", "系统规则 1")
        await manager.add_message("system", "系统规则 2")

        context = await manager.get_context()
        assert len(context) == 2
        assert all(msg["role"] == "system" for msg in context)

    async def test_clear_resets_messages(self) -> None:
        """clear 清空消息历史但保留 system_prompt。"""
        counter = TokenCounter()
        config = _make_context_config()
        manager = ContextManager(config, counter, system_prompt="系统提示")
        await manager.add_message("user", "消息 1")
        await manager.add_message("assistant", "回复 1")
        assert len(manager.messages) == 2

        await manager.clear()
        assert len(manager.messages) == 0
        assert manager.compressed_summary == ""
        # system_prompt 的 token 仍计入
        assert manager.total_tokens > 0


class TestTokenCountTracking:
    """token 计数跟踪测试。"""

    async def test_get_stats_returns_correct_values(self) -> None:
        """get_stats 返回正确的统计信息。"""
        counter = TokenCounter()
        config = _make_context_config(max_tokens=1000)
        manager = ContextManager(config, counter, system_prompt="提示")
        await manager.add_message("user", "消息内容")

        stats = manager.get_stats()
        assert stats["max_tokens"] == 1000
        assert stats["message_count"] == 1
        assert stats["compression_count"] == 0
        assert stats["total_tokens"] > 0
        assert 0.0 <= stats["utilization"] <= 1.0

    async def test_utilization_zero_when_max_tokens_zero(self) -> None:
        """max_tokens=0 时 utilization 为 0。"""
        counter = TokenCounter()
        config = _make_context_config(max_tokens=0)
        manager = ContextManager(config, counter)
        stats = manager.get_stats()
        assert stats["utilization"] == 0.0

    async def test_update_usage_accumulates(self) -> None:
        """update_usage 累计 input/output token 用量。"""
        counter = TokenCounter()
        config = _make_context_config()
        manager = ContextManager(config, counter)
        await manager.update_usage(input_tokens=100, output_tokens=50)
        await manager.update_usage(input_tokens=200, output_tokens=80)
        assert manager._usage["input"] == 300
        assert manager._usage["output"] == 130


class TestLayeredCompression:
    """分层压缩路径测试，覆盖 _do_layered_compress。"""

    async def test_layered_compression_triggered(self) -> None:
        """启用分层压缩时使用 LayeredCompressor 路径。"""
        counter = TokenCounter()
        config = ContextConfig(
            max_tokens=200,
            compression_threshold=0.3,
            critical_threshold=0.9,
            preserve_recent_turns=1,
            compression_strategy="layered",
        )
        manager = ContextManager(config, counter)
        # 添加足够消息触发压缩
        await _add_turns(manager, 5)
        len(manager.messages)

        stats = await manager.maybe_compress()

        assert stats is not None
        assert stats.strategy.startswith("layered:")
        assert manager.get_stats()["compression_count"] >= 1

    async def test_layered_compression_force_compress(self) -> None:
        """force_compress 在分层压缩模式下触发分层压缩。"""
        counter = TokenCounter()
        config = ContextConfig(
            max_tokens=100000,
            preserve_recent_turns=2,
            compression_strategy="layered",
        )
        manager = ContextManager(config, counter)
        await _add_turns(manager, 4)

        stats = await manager.force_compress()
        assert stats is not None
        assert "layered" in stats.strategy

    async def test_layered_compression_with_compressor_provider(self) -> None:
        """分层压缩模式下从 compressor 获取 provider。"""
        from collections.abc import AsyncIterator
        from typing import Any

        from codepilot.providers.base import (
            AgentEvent,
            BaseProvider,
            Done,
            TextDelta,
        )
        from codepilot.providers.base import (
            Message as BaseMessage,
        )

        class _StubProvider(BaseProvider):
            def __init__(self) -> None:
                self.call_count = 0

            async def chat(
                self,
                messages: list[BaseMessage],
                tools: list[dict[str, Any]] | None = None,
                system_prompt: str = "",
                stream: bool = True,
            ) -> AsyncIterator[AgentEvent]:
                self.call_count += 1
                yield TextDelta(text="分层摘要")
                yield Done(stop_reason="end_turn")

            def format_tool_result(
                self, role: str, tool_call_id: str, content: str
            ) -> dict[str, Any]:
                return {"role": role, "tool_call_id": tool_call_id, "content": content}

            def format_assistant_message(
                self, text: str, tool_calls: list[Any]
            ) -> dict[str, Any]:
                return {"role": "assistant", "content": text}

        counter = TokenCounter()
        from codepilot.context.compressor import ContextCompressor

        provider = _StubProvider()
        compressor = ContextCompressor(
            provider=provider,
            token_counter=counter,
            strategy="truncate",
            save_full_history=False,
        )
        config = ContextConfig(
            max_tokens=200,
            compression_threshold=0.3,
            preserve_recent_turns=1,
            compression_strategy="layered",
        )
        manager = ContextManager(config, counter, compressor=compressor)
        await _add_turns(manager, 5)

        await manager.maybe_compress()
        # provider 应可从 compressor 获取（Layer 2 可能调用）
        assert manager.compressor is not None
        assert manager.compressor.provider is provider


class TestContextCompressedSummary:
    """压缩摘要注入上下文测试。"""

    async def test_compressed_summary_injected_into_context(self) -> None:
        """压缩后 compressed_summary 作为 assistant 消息注入上下文。"""
        counter = TokenCounter()
        compressor = ContextCompressor(
            token_counter=counter,
            strategy="truncate",
            save_full_history=False,
        )
        config = _make_context_config(
            max_tokens=200,
            compression_threshold=0.3,
            preserve_recent_turns=1,
        )
        manager = ContextManager(config, counter, compressor=compressor)
        await _add_turns(manager, 5)

        await manager.maybe_compress()
        assert manager.compressed_summary != ""

        context = await manager.get_context()
        # 应包含压缩摘要消息
        summary_msgs = [
            m
            for m in context
            if "[Previous conversation summary]" in str(m.get("content", ""))
        ]
        assert len(summary_msgs) >= 1

    async def test_maybe_compress_max_tokens_zero_returns_none(self) -> None:
        """max_tokens=0 时 maybe_compress 返回 None。"""
        counter = TokenCounter()
        config = _make_context_config(max_tokens=0)
        manager = ContextManager(config, counter)
        await manager.add_message("user", "消息")
        stats = await manager.maybe_compress()
        assert stats is None

    async def test_force_compress_no_compressible_returns_none_strategy(self) -> None:
        """消息数不足保留轮数时 force_compress 返回 strategy=none。"""
        counter = TokenCounter()
        config = _make_context_config(
            max_tokens=100000,
            preserve_recent_turns=4,
        )
        manager = ContextManager(config, counter)
        await manager.add_message("user", "仅一条消息")
        stats = await manager.force_compress()
        assert stats.strategy == "none"
        assert stats.messages_compressed == 0
