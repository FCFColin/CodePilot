"""ContextCompressor 单元测试（扩展覆盖）。

覆盖 compressor.py 中未覆盖的关键路径：
- 压缩策略选择（summary/truncate/hybrid）
- summary 策略在 provider 不可用/失败时回退到 truncate
- 空上下文、单条消息、全 system 消息等边界情况
- 压缩后 token 数减少
- 消息摘要生成有效性
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Any

from codepilot.context.compressor import ContextCompressor
from codepilot.context.token_counter import TokenCounter
from codepilot.providers.base import (
    AgentEvent,
    BaseProvider,
    Done,
    Message,
    TextDelta,
)

# ============================================================================
# 辅助类
# ============================================================================


class _StubProvider(BaseProvider):
    """测试用 stub provider，返回预设响应，可模拟错误。"""

    def __init__(
        self,
        response: str = "压缩摘要内容",
        stop_reason: str = "end_turn",
        raise_exc: Exception | None = None,
    ) -> None:
        self.response = response
        self.stop_reason = stop_reason
        self.raise_exc = raise_exc
        self.call_count = 0

    async def chat(
        self,
        messages: list[Message],
        tools: list[dict[str, Any]] | None = None,
        system_prompt: str = "",
        stream: bool = True,
    ) -> AsyncIterator[AgentEvent]:
        self.call_count += 1
        if self.raise_exc is not None:
            raise self.raise_exc
            yield  # 让 Python 识别为 async generator
        yield TextDelta(text=self.response)
        yield Done(stop_reason=self.stop_reason)

    def format_tool_result(
        self,
        role: str,
        tool_call_id: str,
        content: str,
    ) -> dict[str, Any]:
        return {"role": role, "tool_call_id": tool_call_id, "content": content}

    def format_assistant_message(
        self,
        text: str,
        tool_calls: list[Any],
    ) -> dict[str, Any]:
        return {"role": "assistant", "content": text}


def _make_messages(n_turns: int, content_size: int = 5) -> list[Message]:
    """生成 n_turns 轮 user+assistant 对话消息。"""
    messages: list[Message] = []
    for i in range(n_turns):
        messages.append(Message(role="user", content=f"用户问题 {i} " * content_size))
        messages.append(
            Message(role="assistant", content=f"助手回答 {i} " * content_size)
        )
    return messages


# ============================================================================
# 测试类
# ============================================================================


class TestCompressorStrategySelection:
    """压缩策略选择测试。"""

    async def test_truncate_strategy_triggers(self) -> None:
        """truncate 策略：直接丢弃可压缩区，生成简短摘要。"""
        counter = TokenCounter()
        compressor = ContextCompressor(
            token_counter=counter,
            strategy="truncate",
            save_full_history=False,
        )
        messages = _make_messages(n_turns=4)
        summary, stats, summary_msg = await compressor.compress(
            messages, preserve_recent_turns=1
        )
        assert stats.strategy == "truncate"
        assert "truncated" in summary
        assert stats.messages_compressed == 6  # 前 3 轮被压缩

    async def test_summary_fallback_when_provider_none(self) -> None:
        """summary 策略在 provider 为 None 时回退到 truncate。"""
        counter = TokenCounter()
        compressor = ContextCompressor(
            provider=None,
            token_counter=counter,
            strategy="summary",
            save_full_history=False,
        )
        messages = _make_messages(n_turns=3)
        summary, stats, _ = await compressor.compress(messages, preserve_recent_turns=1)
        # provider 不可用应回退到 truncate
        assert "truncated" in summary
        assert stats.messages_compressed > 0

    async def test_summary_fallback_on_provider_error(self) -> None:
        """summary 策略在 provider 抛异常时回退到 truncate。"""
        counter = TokenCounter()
        provider = _StubProvider(raise_exc=RuntimeError("provider down"))
        compressor = ContextCompressor(
            provider=provider,
            token_counter=counter,
            strategy="summary",
            save_full_history=False,
        )
        messages = _make_messages(n_turns=3)
        summary, stats, _ = await compressor.compress(messages, preserve_recent_turns=1)
        assert provider.call_count == 1
        assert "truncated" in summary

    async def test_summary_fallback_on_error_stop_reason(self) -> None:
        """summary 策略在 provider 返回 error stop_reason 时回退到 truncate。"""
        counter = TokenCounter()
        provider = _StubProvider(stop_reason="error: rate limited")
        compressor = ContextCompressor(
            provider=provider,
            token_counter=counter,
            strategy="summary",
            save_full_history=False,
        )
        messages = _make_messages(n_turns=3)
        summary, stats, _ = await compressor.compress(messages, preserve_recent_turns=1)
        assert "truncated" in summary

    async def test_summary_fallback_on_empty_response(self) -> None:
        """summary 策略在 provider 返回空摘要时回退到 truncate。"""
        counter = TokenCounter()
        provider = _StubProvider(response="   ")
        compressor = ContextCompressor(
            provider=provider,
            token_counter=counter,
            strategy="summary",
            save_full_history=False,
        )
        messages = _make_messages(n_turns=3)
        summary, stats, _ = await compressor.compress(messages, preserve_recent_turns=1)
        assert "truncated" in summary

    async def test_hybrid_strategy_with_provider(self) -> None:
        """hybrid 策略：工具输出截断 + 对话 summary。"""
        counter = TokenCounter()
        provider = _StubProvider(response="对话摘要")
        compressor = ContextCompressor(
            provider=provider,
            token_counter=counter,
            strategy="hybrid",
            save_full_history=False,
        )
        messages = _make_messages(n_turns=3)
        summary, stats, _ = await compressor.compress(messages, preserve_recent_turns=1)
        assert stats.strategy == "hybrid"
        assert summary != ""


class TestCompressorEdgeCases:
    """压缩器边界情况测试。"""

    async def test_empty_context_no_messages(self) -> None:
        """空上下文（无消息）时返回空摘要。"""
        counter = TokenCounter()
        compressor = ContextCompressor(
            token_counter=counter,
            strategy="truncate",
            save_full_history=False,
        )
        summary, stats, summary_msg = await compressor.compress(
            [], preserve_recent_turns=4
        )
        assert summary == ""
        assert stats.messages_compressed == 0
        assert stats.before_tokens == 0
        assert summary_msg is None

    async def test_single_message_nothing_to_compress(self) -> None:
        """单条消息上下文：无可压缩内容。"""
        counter = TokenCounter()
        compressor = ContextCompressor(
            token_counter=counter,
            strategy="truncate",
            save_full_history=False,
        )
        messages = [Message(role="user", content="只有一条消息")]
        summary, stats, summary_msg = await compressor.compress(
            messages, preserve_recent_turns=4
        )
        # 不足 4 轮 user 消息，全部保留
        assert summary == ""
        assert stats.messages_compressed == 0
        assert summary_msg is None

    async def test_all_system_messages_preserved(self) -> None:
        """全 system 消息：无 user 消息触发分界，全部保留不压缩。"""
        counter = TokenCounter()
        compressor = ContextCompressor(
            token_counter=counter,
            strategy="truncate",
            save_full_history=False,
        )
        messages = [
            Message(role="system", content="系统提示 1"),
            Message(role="system", content="系统提示 2"),
            Message(role="system", content="系统提示 3"),
        ]
        summary, stats, summary_msg = await compressor.compress(
            messages, preserve_recent_turns=1
        )
        # 没有 user 消息，split_messages 返回 ([], all)
        assert summary == ""
        assert stats.messages_compressed == 0
        assert summary_msg is None

    async def test_compress_reduces_token_count(self) -> None:
        """压缩后 token 数应减少。"""
        counter = TokenCounter()
        compressor = ContextCompressor(
            token_counter=counter,
            strategy="truncate",
            save_full_history=False,
        )
        # 构造大量消息使可压缩区远大于保留区
        messages = _make_messages(n_turns=10, content_size=30)
        before_tokens = counter.count_messages(messages)
        summary, stats, _ = await compressor.compress(messages, preserve_recent_turns=2)
        assert stats.before_tokens == before_tokens
        assert stats.after_tokens < before_tokens
        assert stats.messages_compressed > 0

    async def test_context_fitting_with_token_budget(self) -> None:
        """压缩后摘要 + 保留区 token 应小于原始 token。"""
        counter = TokenCounter()
        compressor = ContextCompressor(
            token_counter=counter,
            strategy="truncate",
            save_full_history=False,
        )
        messages = _make_messages(n_turns=8, content_size=20)
        summary, stats, summary_msg = await compressor.compress(
            messages, preserve_recent_turns=2, max_tokens=50000
        )
        # after_tokens = summary_tokens + preserved_tokens
        assert stats.after_tokens < stats.before_tokens
        # summary_message 应包含压缩标记
        assert summary_msg is not None
        assert summary_msg.get("_compressed") is True


class TestCompressorSummarization:
    """消息摘要生成测试。"""

    async def test_summary_produces_valid_summary(self) -> None:
        """summary 策略生成有效摘要内容。"""
        counter = TokenCounter()
        provider = _StubProvider(response="## CONTEXT\n完成了文件创建任务")
        compressor = ContextCompressor(
            provider=provider,
            token_counter=counter,
            strategy="summary",
            save_full_history=False,
        )
        messages = _make_messages(n_turns=4)
        summary, stats, summary_msg = await compressor.compress(
            messages, preserve_recent_turns=1
        )
        assert summary == "## CONTEXT\n完成了文件创建任务"
        assert stats.strategy == "summary"
        assert provider.call_count == 1
        # summary_message 格式正确
        assert summary_msg is not None
        assert "[Earlier conversation summary]" in summary_msg["content"]
        assert summary_msg["role"] == "assistant"

    async def test_truncate_summary_format(self) -> None:
        """truncate 摘要包含消息数和 token 数信息。"""
        counter = TokenCounter()
        compressor = ContextCompressor(
            token_counter=counter,
            strategy="truncate",
            save_full_history=False,
        )
        messages = _make_messages(n_turns=3)
        summary, _, _ = await compressor.compress(messages, preserve_recent_turns=1)
        assert "messages" in summary
        assert "tokens" in summary

    async def test_unknown_strategy_falls_back_to_truncate(self) -> None:
        """未知策略回退到 truncate（防御性编程路径）。"""
        counter = TokenCounter()
        compressor = ContextCompressor(
            token_counter=counter,
            strategy="truncate",
            save_full_history=False,
        )
        # 强制设置非法策略值测试防御性回退
        compressor.strategy = "unknown_strategy"  # type: ignore[assignment]
        messages = _make_messages(n_turns=3)
        summary, stats, _ = await compressor.compress(messages, preserve_recent_turns=1)
        assert stats.strategy == "truncate"
        assert "truncated" in summary


class TestCompressorHelperMethods:
    """压缩器辅助方法测试，覆盖 _content_to_text 等。"""

    def test_content_to_text_string(self) -> None:
        """_content_to_text 对字符串直接返回。"""
        counter = TokenCounter()
        compressor = ContextCompressor(
            token_counter=counter, strategy="truncate", save_full_history=False
        )
        assert compressor._content_to_text("hello") == "hello"

    def test_content_to_text_none(self) -> None:
        """_content_to_text 对 None 返回空字符串。"""
        counter = TokenCounter()
        compressor = ContextCompressor(
            token_counter=counter, strategy="truncate", save_full_history=False
        )
        assert compressor._content_to_text(None) == ""

    def test_content_to_text_list_with_text_blocks(self) -> None:
        """_content_to_text 对含 text block 的 list 拼接文本。"""
        counter = TokenCounter()
        compressor = ContextCompressor(
            token_counter=counter, strategy="truncate", save_full_history=False
        )
        content = [
            {"type": "text", "text": "第一段"},
            {"type": "text", "text": "第二段"},
        ]
        result = compressor._content_to_text(content)
        assert "第一段" in result
        assert "第二段" in result

    def test_content_to_text_list_with_string_items(self) -> None:
        """_content_to_text 对字符串列表拼接。"""
        counter = TokenCounter()
        compressor = ContextCompressor(
            token_counter=counter, strategy="truncate", save_full_history=False
        )
        result = compressor._content_to_text(["a", "b"])
        assert "a" in result
        assert "b" in result

    def test_content_to_text_list_with_type_only_block(self) -> None:
        """_content_to_text 对仅含 type 的 block 输出 [type] 标记。"""
        counter = TokenCounter()
        compressor = ContextCompressor(
            token_counter=counter, strategy="truncate", save_full_history=False
        )
        result = compressor._content_to_text([{"type": "tool_use"}])
        assert "[tool_use]" in result

    def test_content_to_text_other_type(self) -> None:
        """_content_to_text 对其他类型转字符串。"""
        counter = TokenCounter()
        compressor = ContextCompressor(
            token_counter=counter, strategy="truncate", save_full_history=False
        )
        assert compressor._content_to_text(123) == "123"

    def test_is_tool_output_string_with_result_marker(self) -> None:
        """_is_tool_output 识别含 'Result:' 的字符串。"""
        counter = TokenCounter()
        compressor = ContextCompressor(
            token_counter=counter, strategy="truncate", save_full_history=False
        )
        assert compressor._is_tool_output("Result: success") is True

    def test_is_tool_output_long_string(self) -> None:
        """_is_tool_output 识别超长字符串（>500 字符）。"""
        counter = TokenCounter()
        compressor = ContextCompressor(
            token_counter=counter, strategy="truncate", save_full_history=False
        )
        assert compressor._is_tool_output("x" * 501) is True
        assert compressor._is_tool_output("x" * 100) is False

    def test_is_tool_output_list_with_result(self) -> None:
        """_is_tool_output 识别 list 中含 'Result:' 的 block。"""
        counter = TokenCounter()
        compressor = ContextCompressor(
            token_counter=counter, strategy="truncate", save_full_history=False
        )
        assert compressor._is_tool_output([{"text": "Result: ok"}]) is True

    def test_is_tool_output_list_long_block(self) -> None:
        """_is_tool_output 识别 list 中超长 block。"""
        counter = TokenCounter()
        compressor = ContextCompressor(
            token_counter=counter, strategy="truncate", save_full_history=False
        )
        assert compressor._is_tool_output([{"text": "x" * 501}]) is True

    def test_is_tool_output_other_type(self) -> None:
        """_is_tool_output 对非 str/list 类型返回 False。"""
        counter = TokenCounter()
        compressor = ContextCompressor(
            token_counter=counter, strategy="truncate", save_full_history=False
        )
        assert compressor._is_tool_output(123) is False

    def test_truncate_large_tool_results_dict_msg(self) -> None:
        """_truncate_large_tool_results 处理 dict 格式的 tool 消息。"""
        counter = TokenCounter()
        compressor = ContextCompressor(
            token_counter=counter, strategy="hybrid", save_full_history=False
        )
        large_content = "\n".join(f"line {i}: " + "x" * 200 for i in range(50))
        tool_msg: dict[str, Any] = {"role": "tool", "content": large_content}
        result = compressor._truncate_large_tool_results([tool_msg])
        assert "lines truncated" in result[0]["content"]
        assert result[0]["role"] == "tool"

    def test_truncate_large_tool_results_short_content_unchanged(self) -> None:
        """_truncate_large_tool_results 对短内容不截断。"""
        counter = TokenCounter()
        compressor = ContextCompressor(
            token_counter=counter, strategy="hybrid", save_full_history=False
        )
        tool_msg: dict[str, Any] = {"role": "tool", "content": "short result"}
        result = compressor._truncate_large_tool_results([tool_msg])
        assert result[0]["content"] == "short result"

    def test_truncate_large_tool_results_non_tool_unchanged(self) -> None:
        """_truncate_large_tool_results 对非 tool 角色消息不截断。"""
        counter = TokenCounter()
        compressor = ContextCompressor(
            token_counter=counter, strategy="hybrid", save_full_history=False
        )
        msg = Message(role="user", content="x" * 10000)
        result = compressor._truncate_large_tool_results([msg])
        assert len(result) == 1


class TestCompressorHistoryFile:
    """历史文件写入测试，覆盖 _append_history / _write_lines。"""

    async def test_append_history_writes_jsonl(self, tmp_path: Any) -> None:
        """_append_history 将消息写入 JSONL 文件。"""
        history_file = tmp_path / "history.jsonl"
        counter = TokenCounter()
        compressor = ContextCompressor(
            token_counter=counter,
            strategy="truncate",
            save_full_history=True,
            history_file=str(history_file),
        )
        messages = [
            Message(role="user", content="测试消息"),
            Message(role="assistant", content="回复"),
        ]
        await compressor._append_history(messages)
        assert history_file.exists()
        content = history_file.read_text(encoding="utf-8")
        lines = [line for line in content.strip().split("\n") if line]
        assert len(lines) == 2
        import json as _json

        record = _json.loads(lines[0])
        assert record["role"] == "user"
        assert record["content"] == "测试消息"

    async def test_append_history_empty_messages_noop(self, tmp_path: Any) -> None:
        """_append_history 对空消息列表不写文件。"""
        history_file = tmp_path / "history.jsonl"
        counter = TokenCounter()
        compressor = ContextCompressor(
            token_counter=counter,
            strategy="truncate",
            save_full_history=True,
            history_file=str(history_file),
        )
        await compressor._append_history([])
        assert not history_file.exists()

    async def test_append_history_list_content(self, tmp_path: Any) -> None:
        """_append_history 序列化 list content 为 JSON 字符串。"""
        history_file = tmp_path / "history.jsonl"
        counter = TokenCounter()
        compressor = ContextCompressor(
            token_counter=counter,
            strategy="truncate",
            save_full_history=True,
            history_file=str(history_file),
        )
        messages = [
            Message(
                role="assistant",
                content=[{"type": "text", "text": "block 内容"}],
            )
        ]
        await compressor._append_history(messages)
        import json as _json

        content = history_file.read_text(encoding="utf-8")
        record = _json.loads(content.strip())
        assert "block" in record["content"]

    async def test_append_history_none_content(self, tmp_path: Any) -> None:
        """_append_history 对 None content 写空字符串。"""
        history_file = tmp_path / "history.jsonl"
        counter = TokenCounter()
        compressor = ContextCompressor(
            token_counter=counter,
            strategy="truncate",
            save_full_history=True,
            history_file=str(history_file),
        )
        messages = [Message(role="user", content=None)]
        await compressor._append_history(messages)
        import json as _json

        content = history_file.read_text(encoding="utf-8")
        record = _json.loads(content.strip())
        assert record["content"] == ""

    async def test_write_lines_handles_os_error(self) -> None:
        """_write_lines 写入失败时不抛异常（仅记录日志）。"""
        counter = TokenCounter()
        compressor = ContextCompressor(
            token_counter=counter,
            strategy="truncate",
            save_full_history=False,
            history_file="/nonexistent_dir/deep/path/history.jsonl",
        )
        # 不应抛出异常
        compressor._write_lines(['{"test": 1}'])

    async def test_compress_with_save_history(self, tmp_path: Any) -> None:
        """save_full_history=True 时压缩前写入历史文件。"""
        history_file = tmp_path / "history.jsonl"
        counter = TokenCounter()
        compressor = ContextCompressor(
            token_counter=counter,
            strategy="truncate",
            save_full_history=True,
            history_file=str(history_file),
        )
        messages = _make_messages(n_turns=3)
        await compressor.compress(messages, preserve_recent_turns=1)
        assert history_file.exists()


class TestCompressorHybridStrategy:
    """hybrid 策略专项测试，覆盖工具输出截断路径。"""

    async def test_hybrid_with_tool_output(self) -> None:
        """hybrid 策略对工具输出生成截断标记。"""
        counter = TokenCounter()
        compressor = ContextCompressor(
            token_counter=counter,
            strategy="hybrid",
            save_full_history=False,
        )
        messages = [
            Message(role="user", content="问题 1"),
            Message(role="assistant", content="回答 1"),
            Message(role="user", content="运行命令"),
            Message(role="tool", content="Result: " + "x" * 600),
            Message(role="user", content="问题 2"),
            Message(role="assistant", content="回答 2"),
        ]
        summary, stats, _ = await compressor.compress(messages, preserve_recent_turns=1)
        assert stats.strategy == "hybrid"
        assert "Tool output truncated" in summary

    async def test_hybrid_no_provider_uses_truncate(self) -> None:
        """hybrid 策略在无 provider 时对对话部分用 truncate。"""
        counter = TokenCounter()
        compressor = ContextCompressor(
            provider=None,
            token_counter=counter,
            strategy="hybrid",
            save_full_history=False,
        )
        messages = _make_messages(n_turns=3)
        summary, stats, _ = await compressor.compress(messages, preserve_recent_turns=1)
        assert stats.strategy == "hybrid"
        assert "truncated" in summary

    async def test_hybrid_only_tool_outputs(self) -> None:
        """hybrid 策略在仅有工具输出时生成截断标记无对话摘要。"""
        counter = TokenCounter()
        compressor = ContextCompressor(
            token_counter=counter,
            strategy="hybrid",
            save_full_history=False,
        )
        messages = [
            Message(role="user", content="q1"),
            Message(role="tool", content="Result: " + "x" * 600),
            Message(role="user", content="q2"),
            Message(role="assistant", content="a2"),
        ]
        summary, stats, _ = await compressor.compress(messages, preserve_recent_turns=1)
        assert "Tool output truncated" in summary
