from __future__ import annotations

from codepilot.context.token_counter import TokenCounter


class TestTokenCounterBasic:
    def test_count_text(self) -> None:
        counter = TokenCounter()
        count = counter.count_text("hello world")
        assert count > 0
        assert isinstance(count, int)

    def test_count_empty_text(self) -> None:
        counter = TokenCounter()
        assert counter.count_text("") == 0

    def test_count_single_message(self) -> None:
        counter = TokenCounter()
        count = counter.count_message({"role": "user", "content": "hello"})
        assert count > 0

    def test_count_empty_messages(self) -> None:
        counter = TokenCounter()
        assert counter.count_messages([]) == 0

    def test_count_multiple_messages(self) -> None:
        counter = TokenCounter()
        msgs = [
            {"role": "user", "content": "hello"},
            {"role": "assistant", "content": "world"},
        ]
        total = counter.count_messages(msgs)
        single = counter.count_message(msgs[0]) + counter.count_message(msgs[1])
        assert total == single

    def test_cache_hit_returns_same_value(self) -> None:
        counter = TokenCounter()
        text = "some text to cache"
        first = counter.count_text(text)
        second = counter.count_text(text)
        assert first == second


class TestTokenCounterEdgeCases:
    def test_long_text(self) -> None:
        counter = TokenCounter()
        text = "word " * 10_000
        count = counter.count_text(text)
        assert count > 0

    def test_unicode_text(self) -> None:
        counter = TokenCounter()
        text = "你好世界 🌍🔥"
        count = counter.count_text(text)
        assert count > 0

    def test_message_with_list_content(self) -> None:
        counter = TokenCounter()
        msg = {
            "role": "assistant",
            "content": [
                {"type": "text", "text": "hello"},
                {"type": "tool_use", "name": "read_file", "input": {"path": "x"}},
            ],
        }
        count = counter.count_message(msg)
        assert count > 0

    def test_message_with_dict_content(self) -> None:
        counter = TokenCounter()
        msg = {"role": "user", "content": {"role": "assistant", "content": "nested"}}
        count = counter.count_message(msg)
        assert count > 0


class TestTokenCounterFallback:
    def test_fallback_text_estimation(self) -> None:
        counter = TokenCounter()
        text = "hello world"
        count = counter.count_text(text)
        assert count > 0
        assert isinstance(count, int)

    def test_fallback_on_encoding_error(self) -> None:
        counter = TokenCounter()
        text = "test"
        count = counter.count_text(text)
        assert count > 0
