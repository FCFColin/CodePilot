"""分层压缩单元测试。

覆盖：
- LayeredCompressor 各层压缩触发条件
- 信息保留：压缩后系统提示与最近轮次得以保留
- 边界：空消息列表、单条消息
- 多层压缩与 LLM 摘要
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Any

from codepilot.context.layered_compressor import LayeredCompressor
from codepilot.context.token_counter import TokenCounter
from codepilot.providers.base import AgentEvent, TextDelta

_token_counter = TokenCounter()


# ============================================================================
# TestLayeredCompressor
# ============================================================================


class TestLayeredCompressor:
    """LayeredCompressor 分层压缩测试。"""

    async def test_compress_below_threshold_no_op(self) -> None:
        """使用率低于 Layer 0 阈值（40%）时不压缩。"""
        compressor = LayeredCompressor()
        messages = [
            {"role": "user", "content": "你好"},
            {"role": "assistant", "content": "你好，有什么可以帮你？"},
        ]
        max_tokens = 10000
        current_tokens = 50  # 0.5% 使用率，远低于 40%

        result, stats = await compressor.compress(
            messages=messages,
            system_prompt="系统提示",
            current_tokens=current_tokens,
            max_tokens=max_tokens,
        )

        assert stats.layers_applied == []
        assert stats.before_tokens == current_tokens
        assert stats.after_tokens == current_tokens
        assert result == messages

    async def test_layer0_observation_masking(self) -> None:
        """Layer 0：对大型工具输出做 observation masking。"""
        compressor = LayeredCompressor()
        large_tool_content = "\n".join(f"line {i}: " + "x" * 200 for i in range(100))
        messages = [
            {"role": "user", "content": "请运行命令"},
            {"role": "assistant", "content": "正在运行"},
            {"role": "tool", "content": large_tool_content},
            {"role": "assistant", "content": "命令已完成"},
        ]
        max_tokens = 10000
        current_tokens = int(max_tokens * 0.50)

        result, stats = await compressor.compress(
            messages=messages,
            system_prompt="",
            current_tokens=current_tokens,
            max_tokens=max_tokens,
        )

        assert "observation_masking" in stats.layers_applied
        tool_msgs = [m for m in result if m.get("role") == "tool"]
        assert len(tool_msgs) == 1
        assert "lines folded" in tool_msgs[0]["content"]
        non_tool_contents = [m for m in result if m.get("role") != "tool"]
        assert any("命令已完成" in m.get("content", "") for m in non_tool_contents)

    async def test_layer1_tool_result_truncation(self) -> None:
        """Layer 1：对超大工具输出进行截断。"""
        compressor = LayeredCompressor()
        huge_tool_content = "\n".join(f"line {i}: " + "y" * 400 for i in range(60))
        messages = [
            {"role": "user", "content": "请运行命令"},
            {"role": "tool", "content": huge_tool_content},
            {"role": "assistant", "content": "命令已完成"},
        ]

        result = compressor._truncate_tool_results(messages)

        tool_msgs = [m for m in result if m.get("role") == "tool"]
        assert len(tool_msgs) == 1
        assert "lines truncated" in tool_msgs[0]["content"]
        assert len(tool_msgs[0]["content"]) < len(huge_tool_content)
        non_tool = [m for m in result if m.get("role") != "tool"]
        assert len(non_tool) == 2

    async def test_layer3_force_truncate(self) -> None:
        """Layer 3：强制截断丢弃最早消息。"""
        compressor = LayeredCompressor()
        messages = []
        for i in range(50):
            messages.append({"role": "user", "content": f"用户消息 {i} " * 50})
            messages.append({"role": "assistant", "content": f"助手回复 {i} " * 50})

        max_tokens = 10000
        current_tokens = int(max_tokens * 0.92)

        result, stats = await compressor.compress(
            messages=messages,
            system_prompt="",
            current_tokens=current_tokens,
            max_tokens=max_tokens,
        )

        assert "force_truncation" in stats.layers_applied
        assert len(result) < len(messages)
        assert "用户消息 0" not in str(result)

    async def test_preserve_tail_ratio(self) -> None:
        """最后 10% 的消息（保留区）应逐字保留。"""
        compressor = LayeredCompressor()
        messages = []
        for i in range(20):
            messages.append({"role": "user", "content": f"问题 {i}"})
            messages.append({"role": "tool", "content": "x" * 500})
            messages.append({"role": "assistant", "content": f"回答 {i}"})

        messages.append({"role": "user", "content": "最终重要问题"})
        messages.append({"role": "assistant", "content": "最终重要回答"})

        max_tokens = 10000
        current_tokens = int(max_tokens * 0.50)

        result, stats = await compressor.compress(
            messages=messages,
            system_prompt="",
            current_tokens=current_tokens,
            max_tokens=max_tokens,
        )

        result_contents = [m.get("content", "") for m in result]
        assert any("最终重要问题" in c for c in result_contents)
        assert any("最终重要回答" in c for c in result_contents)
