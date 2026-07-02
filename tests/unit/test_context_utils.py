"""context/utils 单元测试。

覆盖：split_messages 的分割逻辑、preserve_recent_turns 边界、token_counter 扩展。
"""

from __future__ import annotations

from unittest.mock import Mock

from codepilot.context.utils import split_messages
from codepilot.providers.base import Message


class TestSplitMessages:
    """split_messages 核心逻辑。"""

    def test_empty_messages(self) -> None:
        result = split_messages([], preserve_recent_turns=3)
        assert result == ([], [])

    def test_zero_preserve_turns_returns_all_compressible(self) -> None:
        msgs = [Message(role="user", content="hi"), Message(role="assistant", content="hello")]
        comp, pres = split_messages(msgs, preserve_recent_turns=0)
        assert comp == msgs
        assert pres == []

    def test_fewer_than_preserve_turns_all_preserved(self) -> None:
        msgs = [Message(role="user", content="hi"), Message(role="assistant", content="hello")]
        comp, pres = split_messages(msgs, preserve_recent_turns=5)
        assert comp == []
        assert pres == msgs

    def test_exactly_preserve_turns_all_preserved(self) -> None:
        msgs = [
            Message(role="user", content="q1"), Message(role="assistant", content="a1"),
            Message(role="user", content="q2"), Message(role="assistant", content="a2"),
        ]
        comp, pres = split_messages(msgs, preserve_recent_turns=2)
        assert comp == []
        assert pres == msgs

    def test_more_than_preserve_turns_splits_correctly(self) -> None:
        msgs = [
            Message(role="user", content="q1"), Message(role="assistant", content="a1"),
            Message(role="user", content="q2"), Message(role="assistant", content="a2"),
            Message(role="user", content="q3"), Message(role="assistant", content="a3"),
        ]
        comp, pres = split_messages(msgs, preserve_recent_turns=2)
        assert comp == msgs[:2]
        assert pres == msgs[2:]

    def test_dict_messages_role_extraction(self) -> None:
        msgs = [{"role": "user", "content": "hi"}, {"role": "assistant", "content": "hello"}]
        comp, pres = split_messages(msgs, preserve_recent_turns=1)
        assert len(comp) == 0
        assert len(pres) == 2

    def test_mixed_message_types(self) -> None:
        msgs = [
            Message(role="system", content="sys"),
            Message(role="user", content="hi"),
            Message(role="assistant", content="hello"),
        ]
        comp, pres = split_messages(msgs, preserve_recent_turns=1)
        assert len(comp) == 1
        assert len(pres) == 2

    def test_preserve_ratio_expands_preserved(self) -> None:
        msgs = [Message(role="user", content=f"q{i}") for i in range(10)]
        token_counter = Mock()
        token_counter.count_messages.side_effect = lambda m: len(m) * 10
        comp, pres = split_messages(msgs, preserve_recent_turns=1,
                                     token_counter=token_counter, min_preserve_ratio=0.5)
        assert len(pres) > 1

    def test_no_preserve_ratio_skips_token_count(self) -> None:
        msgs = [Message(role="user", content=f"q{i}") for i in range(10)]
        comp, pres = split_messages(msgs, preserve_recent_turns=3,
                                     token_counter=None, min_preserve_ratio=0.0)
        assert len(comp) > 0
        assert len(pres) > 0