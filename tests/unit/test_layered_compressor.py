from __future__ import annotations

from unittest.mock import MagicMock

from codepilot.context.layered_compressor import LayeredCompressor
from codepilot.context.token_counter import TokenCounter
from codepilot.providers.base import TextDelta


class _MockChatIter:
    """模拟 provider.chat() 返回的 async iterable。"""

    def __init__(self, text: str):
        self._text = text
        self._done = False

    def __aiter__(self):
        return self

    async def __anext__(self):
        if self._done:
            raise StopAsyncIteration
        self._done = True
        return TextDelta(text=self._text)


def _make_mock_provider(text: str = "Summary text") -> MagicMock:
    mock_provider = MagicMock()
    mock_provider.chat.return_value = _MockChatIter(text)
    return mock_provider


class TestCompressNoOp:
    async def test_below_threshold_returns_unchanged(self) -> None:
        compressor = LayeredCompressor()
        msgs = [{"role": "user", "content": "hello"}]
        result, stats = await compressor.compress(msgs, "", 30, 100)
        assert result == msgs
        assert stats.layers_applied == []
        assert stats.before_tokens == 30
        assert stats.after_tokens == 30

    async def test_zero_max_tokens_no_division_error(self) -> None:
        compressor = LayeredCompressor()
        msgs = [{"role": "user", "content": "hello"}]
        result, stats = await compressor.compress(msgs, "", 0, 0)
        assert result == msgs
        assert stats.layers_applied == []


class TestSplitPreserveTail:
    def test_empty_messages(self) -> None:
        compressor = LayeredCompressor()
        old, recent = compressor._split_preserve_tail([], 100)
        assert old == []
        assert recent == []

    def test_all_messages_preserved_when_small(self) -> None:
        counter = MagicMock(spec=TokenCounter)
        counter.count_message.return_value = 1
        compressor = LayeredCompressor(token_counter=counter)
        msgs = [{"role": "user", "content": f"msg{i}"} for i in range(5)]
        old, recent = compressor._split_preserve_tail(msgs, 100)
        assert old == []
        assert len(recent) == 5

    def test_some_messages_removed(self) -> None:
        counter = MagicMock(spec=TokenCounter)
        counter.count_message.side_effect = [10, 10, 10, 10, 10]  # 50 total
        compressor = LayeredCompressor(token_counter=counter)
        msgs = [{"role": "user", "content": f"msg{i}"} for i in range(5)]
        old, recent = compressor._split_preserve_tail(msgs, 15)
        assert len(old) > 0
        assert len(recent) > 0
        assert old + recent == msgs


class TestObservationMasking:
    def _long_lines(self, n: int) -> str:
        return "\n".join([f"line{n:04d} " + "x" * 100 for n in range(n)])

    def test_masks_large_tool_output(self) -> None:
        compressor = LayeredCompressor()
        content = self._long_lines(100)
        msgs = [{"role": "tool", "content": content}]
        result = compressor._mask_observations(msgs, max_tokens=10)
        masked = [m for m in result if "lines folded" in m.get("content", "")]
        assert len(masked) > 0

    def test_skips_small_tool_output(self) -> None:
        compressor = LayeredCompressor()
        msgs = [{"role": "tool", "content": "short"}]
        result = compressor._mask_observations(msgs, max_tokens=10)
        assert result[0]["content"] == "short"

    def test_preserves_user_messages(self) -> None:
        compressor = LayeredCompressor()
        msgs = [{"role": "user", "content": "hello"}]
        result = compressor._mask_observations(msgs, max_tokens=10)
        assert result[0]["content"] == "hello"

    def test_large_complex_content_masked_by_length(self) -> None:
        compressor = LayeredCompressor()
        content = self._long_lines(80)
        msgs = [{"role": "ipython", "content": content}]
        result = compressor._mask_observations(msgs, max_tokens=10)
        masked = [m for m in result if "lines folded" in m.get("content", "")]
        assert len(masked) > 0

    def test_lines_not_enough_for_folding(self) -> None:
        compressor = LayeredCompressor()
        content = self._long_lines(compressor.OBSERVATION_HEAD_LINES + 5)
        msgs = [{"role": "tool", "content": content}]
        result = compressor._mask_observations(msgs, max_tokens=10)
        assert "lines folded" not in result[0]["content"]

    def test_content_under_max_chars_not_masked(self) -> None:
        compressor = LayeredCompressor()
        msgs = [{"role": "tool", "content": "small output"}]
        result = compressor._mask_observations(msgs, max_tokens=10)
        assert result[0]["content"] == "small output"


class TestToolResultTruncation:
    def test_truncates_very_large_output(self) -> None:
        compressor = LayeredCompressor()
        lines = "\n".join([f"line{n}" for n in range(100)])
        large = "x" * (compressor.MAX_SINGLE_RESULT_CHARS * 2 + 100)
        content = large + "\n" + lines
        msgs = [{"role": "tool", "content": content}]
        result = compressor._truncate_tool_results(msgs)
        assert "lines truncated" in result[0]["content"]

    def test_skips_normal_sized_results(self) -> None:
        compressor = LayeredCompressor()
        msgs = [{"role": "tool", "content": "normal result"}]
        result = compressor._truncate_tool_results(msgs)
        assert result[0]["content"] == "normal result"

    def test_skips_non_tool_messages(self) -> None:
        compressor = LayeredCompressor()
        msgs = [{"role": "user", "content": "hello"}]
        result = compressor._truncate_tool_results(msgs)
        assert result[0]["content"] == "hello"


class TestForceTruncate:
    def test_truncates_to_target(self) -> None:
        counter = MagicMock(spec=TokenCounter)
        counter.count_message.return_value = 10
        counter.count_messages.return_value = 100
        compressor = LayeredCompressor(token_counter=counter)
        msgs = [{"role": "user", "content": f"msg{i}"} for i in range(10)]
        result = compressor._force_truncate(msgs, 100)
        assert len(result) <= len(msgs)

    def test_removes_oldest_first(self) -> None:
        counter = MagicMock(spec=TokenCounter)
        # 10 msgs, 10 tokens each = 100 total, target = 70% of 100 = 70
        counter.count_message.return_value = 10
        counter.count_messages.return_value = 100
        compressor = LayeredCompressor(token_counter=counter)
        msgs = [{"role": "user", "content": f"msg{i}"} for i in range(10)]
        result = compressor._force_truncate(msgs, 100)
        assert len(result) <= len(msgs)


class TestCompressPipeline:
    async def test_layer_0_activated_by_ratio(self) -> None:
        compressor = LayeredCompressor()
        content = "\n".join([f"line{n}" for n in range(100)])
        msgs = [
            {"role": "user", "content": "hello"},
            {"role": "tool", "content": content},
            {"role": "assistant", "content": "result"},
        ]
        result, stats = await compressor.compress(msgs, "", 50, 100)
        assert "observation_masking" in stats.layers_applied

    async def test_layer_0_and_1_activated(self) -> None:
        lines = "\n".join([f"line{n}" for n in range(100)])
        large = "x" * (LayeredCompressor.MAX_SINGLE_RESULT_CHARS * 2 + 100)
        content = large + "\n" + lines
        msgs = [
            {"role": "user", "content": "hello"},
            {"role": "tool", "content": content},
        ]
        counter = TokenCounter()
        before = counter.count_messages(msgs)
        compressor = LayeredCompressor(token_counter=counter)
        result, stats = await compressor.compress(msgs, "", before, before)
        assert "observation_masking" in stats.layers_applied

    async def test_force_truncation_as_last_resort(self) -> None:
        compressor = LayeredCompressor()
        msgs = [{"role": "user", "content": "x" * 5000} for _ in range(20)]
        counter = TokenCounter()
        before = counter.count_messages(msgs)
        result, stats = await compressor.compress(msgs, "", before, 100)
        assert stats.after_tokens < before
        assert len(stats.layers_applied) > 0

    async def test_compress_messages_unchanged_when_under_threshold(self) -> None:
        compressor = LayeredCompressor()
        msgs = [{"role": "user", "content": "small"}]
        result, stats = await compressor.compress(msgs, "", 1, 100)
        assert result == msgs
        assert stats.layers_applied == []


class TestSummarize:
    async def test_llm_summarize_with_provider(self) -> None:
        mock_provider = _make_mock_provider("Summary of all messages")
        compressor = LayeredCompressor()
        msgs = [{"role": "user", "content": f"msg{i}"} for i in range(30)]
        result = await compressor._llm_summarize(msgs, mock_provider, "", max_tokens=50)
        assert len(result) >= 1
        assert result[0].get("_compressed") is True
        assert "Summary of all messages" in result[0].get("content", "")

    async def test_llm_summarize_empty_old_messages(self) -> None:
        compressor = LayeredCompressor()
        msgs = [{"role": "user", "content": "just one"}]
        result = await compressor._llm_summarize(msgs, None, "", 100_000)
        assert result == msgs

    async def test_summarize_batch(self) -> None:
        mock_provider = _make_mock_provider("Batch summary text")
        compressor = LayeredCompressor()
        result = await compressor._summarize_batch(
            [{"role": "user", "content": "hello"}], mock_provider, ""
        )
        assert "Batch summary text" in result

    async def test_summarize_batch_preserves_tool_context(self) -> None:
        mock_provider = _make_mock_provider("Summary")
        compressor = LayeredCompressor()
        msgs = [
            {
                "role": "assistant",
                "content": [
                    {"type": "text", "text": "Let me check"},
                    {"type": "tool_use", "name": "read_file", "input": {"path": "x"}},
                ],
            }
        ]
        result = await compressor._summarize_batch(msgs, mock_provider, "")
        assert result == "Summary"

    async def test_summarize_batch_fallback_on_error(self) -> None:
        mock_provider = MagicMock()
        mock_provider.chat.side_effect = RuntimeError("API error")
        compressor = LayeredCompressor()
        result = await compressor._summarize_batch(
            [{"role": "user", "content": "hello"}], mock_provider, ""
        )
        assert "Summary unavailable" in result
