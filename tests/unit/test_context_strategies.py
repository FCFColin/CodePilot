from __future__ import annotations

from unittest.mock import MagicMock

from codepilot.context._strategies import (
    _append_history,
    _block_to_text,
    _compress_hybrid,
    _compress_summary,
    _compress_truncate,
    _content_to_text,
    _get_content,
    _get_role,
    _is_tool_output,
    _messages_to_text,
    _truncate_large_tool_results,
    _write_lines,
)
from codepilot.providers.base import Done, Message, TextDelta


class TestGetRole:
    def test_dict_role(self) -> None:
        assert _get_role({"role": "user"}) == "user"

    def test_message_role(self) -> None:
        assert _get_role(Message(role="assistant", content="hi")) == "assistant"

    def test_missing_role(self) -> None:
        assert _get_role({"content": "hi"}) == ""


class TestGetContent:
    def test_dict_content(self) -> None:
        assert _get_content({"content": "hello"}) == "hello"

    def test_message_content(self) -> None:
        assert _get_content(Message(role="user", content="hello")) == "hello"

    def test_missing_content(self) -> None:
        assert _get_content({"role": "user"}) == ""


class TestBlockToText:
    def test_string_block(self) -> None:
        assert _block_to_text("hello") == "hello"

    def test_dict_with_text(self) -> None:
        assert _block_to_text({"type": "text", "text": "hi"}) == "hi"

    def test_dict_with_content(self) -> None:
        assert _block_to_text({"type": "text", "content": "hi"}) == "hi"

    def test_dict_with_nested_text_list(self) -> None:
        block = {"type": "text", "text": ["hello", "world"]}
        assert _block_to_text(block) == "hello\nworld"

    def test_dict_type_only(self) -> None:
        assert _block_to_text({"type": "tool_use"}) == "[tool_use]"

    def test_none(self) -> None:
        assert _block_to_text(None) is None


class TestContentToText:
    def test_string(self) -> None:
        assert _content_to_text("hello") == "hello"

    def test_list_of_blocks(self) -> None:
        content = [{"type": "text", "text": "a"}, {"type": "text", "text": "b"}]
        assert _content_to_text(content) == "a\nb"

    def test_none(self) -> None:
        assert _content_to_text(None) == ""

    def test_other_type(self) -> None:
        assert _content_to_text(42) == "42"


class TestMessagesToText:
    def test_single_message(self) -> None:
        msgs = [Message(role="user", content="hello")]
        assert "[user]: hello" in _messages_to_text(msgs)

    def test_multiple_messages(self) -> None:
        msgs = [
            Message(role="user", content="q"),
            Message(role="assistant", content="a"),
        ]
        text = _messages_to_text(msgs)
        assert "[user]: q" in text
        assert "[assistant]: a" in text


class TestIsToolOutput:
    def test_short_string_no_result(self) -> None:
        assert _is_tool_output("short") is False

    def test_string_with_result_marker(self) -> None:
        assert _is_tool_output("Result: success") is True

    def test_long_string(self) -> None:
        assert _is_tool_output("x" * 600) is True

    def test_list_with_long_block(self) -> None:
        assert _is_tool_output([{"text": "x" * 600}]) is True

    def test_list_no_match(self) -> None:
        assert _is_tool_output([{"text": "short"}]) is False

    def test_non_string_non_list(self) -> None:
        assert _is_tool_output(None) is False
        assert _is_tool_output(42) is False


class TestTruncateLargeToolResults:
    def test_short_tool_result_unchanged(self) -> None:
        msgs = [Message(role="tool", content="short")]
        result = _truncate_large_tool_results(msgs)
        assert len(result) == 1
        assert result[0].content == "short"

    def test_large_tool_result_truncated(self) -> None:
        lines = "\n".join([f"line{n}" for n in range(50)])
        content = "x" * (2000 * 4 + 100) + "\n" + lines
        msgs = [Message(role="tool", content=content)]
        result = _truncate_large_tool_results(msgs)
        assert "lines truncated" in result[0].content

    def test_non_tool_message_unchanged(self) -> None:
        msgs = [Message(role="user", content="user text")]
        result = _truncate_large_tool_results(msgs)
        assert result[0].content == "user text"

    def test_dict_messages_truncated(self) -> None:
        lines = "\n".join([f"line{n}" for n in range(50)])
        content = "x" * (2000 * 4 + 100) + "\n" + lines
        msgs = [{"role": "tool", "content": content}]
        result = _truncate_large_tool_results(msgs)  # type: ignore[arg-type]
        assert "lines truncated" in result[0]["content"]

    def test_not_enough_lines_for_truncation(self) -> None:
        content = "x" * (2000 * 4 + 100) + "\nline1\nline2"
        msgs = [Message(role="tool", content=content)]
        result = _truncate_large_tool_results(msgs)
        assert result[0].content == content

    def test_empty_messages(self) -> None:
        assert _truncate_large_tool_results([]) == []


class TestCompressTruncate:
    def test_truncate_returns_summary(self) -> None:
        mock_counter = MagicMock()
        mock_counter.count_messages.return_value = 42
        msgs = [Message(role="user", content="hello")]
        result = _compress_truncate(msgs, mock_counter)
        assert "1 messages" in result
        assert "42 tokens" in result

    def test_empty_messages(self) -> None:
        mock_counter = MagicMock()
        mock_counter.count_messages.return_value = 0
        result = _compress_truncate([], mock_counter)
        assert "0 messages" in result


class TestCompressSummary:
    async def test_summary_with_provider(self) -> None:
        class MockProvider:
            async def chat(self, messages, **kwargs):
                yield TextDelta(text="Summary text here")
                yield Done(stop_reason="end_turn")

        msgs = [Message(role="user", content="test")]
        mock_counter = MagicMock()
        result = await _compress_summary(msgs, MockProvider(), mock_counter)
        assert "Summary text here" in result

    async def test_fallback_to_truncate_when_provider_none(self) -> None:
        msgs = [Message(role="user", content="test")]
        mock_counter = MagicMock()
        mock_counter.count_messages.return_value = 10
        result = await _compress_summary(msgs, None, mock_counter)
        assert "messages" in result

    async def test_fallback_on_provider_error(self) -> None:
        class ErrorProvider:
            async def chat(self, messages, **kwargs):
                raise RuntimeError("API error")

        msgs = [Message(role="user", content="test")]
        mock_counter = MagicMock()
        mock_counter.count_messages.return_value = 10
        result = await _compress_summary(msgs, ErrorProvider(), mock_counter)
        assert "messages" in result

    async def test_fallback_when_provider_returns_error_stop(self) -> None:
        class ErrorStopProvider:
            async def chat(self, messages, **kwargs):
                yield Done(stop_reason="error: rate_limited")

        msgs = [Message(role="user", content="test")]
        mock_counter = MagicMock()
        mock_counter.count_messages.return_value = 10
        result = await _compress_summary(msgs, ErrorStopProvider(), mock_counter)
        assert "messages" in result

    async def test_fallback_on_empty_summary(self) -> None:
        class EmptyProvider:
            async def chat(self, messages, **kwargs):
                yield TextDelta(text="")
                yield Done(stop_reason="end_turn")

        msgs = [Message(role="user", content="test")]
        mock_counter = MagicMock()
        mock_counter.count_messages.return_value = 10
        result = await _compress_summary(msgs, EmptyProvider(), mock_counter)
        assert "messages" in result


class TestCompressHybrid:
    async def test_hybrid_with_tool_output_and_provider(self) -> None:
        class MockProvider:
            async def chat(self, messages, **kwargs):
                yield TextDelta(text="Summary of conversation")
                yield Done(stop_reason="end_turn")

        mock_counter = MagicMock()
        mock_counter.count_message.return_value = 100
        mock_counter.count_messages.return_value = 200
        msgs = [
            Message(role="user", content="question"),
            Message(role="tool", content="Result: x" * 200),
        ]
        result = await _compress_hybrid(msgs, MockProvider(), mock_counter)
        assert "Tool output truncated" in result
        assert "Summary of conversation" in result

    async def test_hybrid_without_provider_uses_truncate(self) -> None:
        mock_counter = MagicMock()
        mock_counter.count_message.return_value = 50
        mock_counter.count_messages.return_value = 100
        msgs = [Message(role="user", content="hello")]
        result = await _compress_hybrid(msgs, None, mock_counter)
        assert "messages" in result

    async def test_hybrid_all_tool_outputs(self) -> None:
        mock_counter = MagicMock()
        mock_counter.count_message.return_value = 100
        msgs = [
            Message(role="tool", content="Result: " + "x" * 600),
        ]
        result = await _compress_hybrid(msgs, None, mock_counter)
        assert "Tool output truncated" in result


class TestAppendHistory:
    async def test_empty_messages_skips_write(self, tmp_path) -> None:
        hf = str(tmp_path / "history.jsonl")
        await _append_history([], hf)
        assert not (tmp_path / "history.jsonl").exists()

    async def test_writes_messages(self, tmp_path) -> None:
        hf = str(tmp_path / "history.jsonl")
        msgs = [Message(role="user", content="hello")]
        await _append_history(msgs, hf)
        content = (tmp_path / "history.jsonl").read_text(encoding="utf-8")
        assert "user" in content
        assert "hello" in content

    async def test_append_to_existing(self, tmp_path) -> None:
        hf = str(tmp_path / "history.jsonl")
        (tmp_path / "history.jsonl").write_text(
            '{"role": "prev"}\n', encoding="utf-8"
        )
        msgs = [Message(role="user", content="new")]
        await _append_history(msgs, hf)
        lines = (
            (tmp_path / "history.jsonl").read_text(encoding="utf-8").strip().split("\n")
        )
        assert len(lines) == 2

    async def test_dict_content_serialized(self, tmp_path) -> None:
        hf = str(tmp_path / "history.jsonl")
        msgs = [Message(role="user", content={"nested": "value"})]
        await _append_history(msgs, hf)
        content = (tmp_path / "history.jsonl").read_text(encoding="utf-8")
        import json
        record = json.loads(content.strip())
        assert record["content"] == '{"nested": "value"}'

    async def test_none_content_empty_string(self, tmp_path) -> None:
        hf = str(tmp_path / "history.jsonl")
        msgs = [Message(role="user", content=None)]
        await _append_history(msgs, hf)
        content = (tmp_path / "history.jsonl").read_text(encoding="utf-8")
        import json
        record = json.loads(content.strip())
        assert record["content"] == ""


class TestWriteLines:
    def test_write_lines_success(self, tmp_path) -> None:
        hf = str(tmp_path / "output.jsonl")
        _write_lines(["line1", "line2"], hf)
        content = (tmp_path / "output.jsonl").read_text(encoding="utf-8")
        assert "line1" in content
        assert "line2" in content

    def test_write_lines_io_error_does_not_raise(self) -> None:
        _write_lines(["test"], "/invalid/path/file.jsonl")
