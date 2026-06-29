"""session/manager.py 脱敏函数补充测试。

覆盖 _redact_message_content 的 list 分支（dict block / str block / other block）
和 _sanitize_arguments 的 else 分支（非 dict 非 str 值）。
"""

from __future__ import annotations

from unittest.mock import AsyncMock

from codepilot.security.defaults import REDACTED_PLACEHOLDER
from codepilot.session.manager import (
    SessionManager,
    _redact_message_content,
    _redact_sensitive_in_text,
    _sanitize_arguments,
)
from codepilot.session.storage import SessionStorage


class TestRedactMessageContent:
    """覆盖 _redact_message_content 的 str/list/other 分支。"""

    def test_string_content_redacted(self) -> None:
        result = _redact_message_content("password=secret123")
        assert REDACTED_PLACEHOLDER in result

    def test_list_with_dict_blocks(self) -> None:
        content = [
            {"text": "password=hunter2", "type": "text"},
            {"content": "api_key: abcdef", "type": "text"},
            {"thinking": "token=xyz123", "type": "thinking"},
        ]
        result = _redact_message_content(content)
        assert isinstance(result, list)
        assert REDACTED_PLACEHOLDER in result[0]["text"]
        assert REDACTED_PLACEHOLDER in result[1]["content"]
        assert REDACTED_PLACEHOLDER in result[2]["thinking"]

    def test_list_with_str_blocks(self) -> None:
        content = ["password=secret", "normal text"]
        result = _redact_message_content(content)
        assert REDACTED_PLACEHOLDER in result[0]
        assert result[1] == "normal text"

    def test_list_with_other_type_blocks(self) -> None:
        content = [42, None, True]
        result = _redact_message_content(content)
        assert result == [42, None, True]

    def test_other_type_passthrough(self) -> None:
        assert _redact_message_content(42) == 42
        assert _redact_message_content(None) is None
        assert _redact_message_content(True) is True

    def test_dict_block_with_non_string_field(self) -> None:
        content = [{"text": "hello", "count": 42}]
        result = _redact_message_content(content)
        assert result[0]["text"] == "hello"
        assert result[0]["count"] == 42


class TestSanitizeArguments:
    """覆盖 _sanitize_arguments 的各分支。"""

    def test_sensitive_key_redacted(self) -> None:
        args = {"password": "secret", "name": "test"}
        result = _sanitize_arguments(args)
        assert result["password"] == REDACTED_PLACEHOLDER
        assert result["name"] == "test"

    def test_nested_dict(self) -> None:
        args = {"config": {"api_key": "secret"}}
        result = _sanitize_arguments(args)
        assert result["config"]["api_key"] == REDACTED_PLACEHOLDER

    def test_string_value_redacted(self) -> None:
        args = {"query": "password=mypass123"}
        result = _sanitize_arguments(args)
        assert REDACTED_PLACEHOLDER in result["query"]

    def test_other_type_value_passthrough(self) -> None:
        args = {"count": 42, "flag": True, "items": [1, 2, 3]}
        result = _sanitize_arguments(args)
        assert result["count"] == 42
        assert result["flag"] is True
        assert result["items"] == [1, 2, 3]


class TestRedactSensitiveInText:
    """覆盖 _redact_sensitive_in_text 各模式。"""

    def test_multiple_patterns(self) -> None:
        text = "password=secret api_key: key123"
        result = _redact_sensitive_in_text(text)
        assert REDACTED_PLACEHOLDER in result

    def test_no_match(self) -> None:
        text = "this is a normal log message"
        assert _redact_sensitive_in_text(text) == text

    def test_json_format(self) -> None:
        text = '{"token": "abc123"}'
        result = _redact_sensitive_in_text(text)
        assert REDACTED_PLACEHOLDER in result


class TestSessionManagerNoSession:
    """覆盖 SessionManager 在未开始会话时的行为（warning 分支）。"""

    def _make_manager(self) -> SessionManager:
        storage = AsyncMock(spec=SessionStorage)
        return SessionManager(storage=storage, provider="test", model="test")

    def test_add_message_without_session(self) -> None:
        mgr = self._make_manager()
        mgr.add_message("user", "hello")
        # 不应抛异常，只是 warning

    def test_record_tool_call_without_session(self) -> None:
        mgr = self._make_manager()
        mgr.record_tool_call("test_tool", {"arg": "val"}, "result", 10)

    def test_add_thinking_without_session(self) -> None:
        mgr = self._make_manager()
        mgr.add_thinking("thinking content")

    async def test_save_without_session(self) -> None:
        mgr = self._make_manager()
        result = await mgr.save()
        assert result is False


class TestSessionManagerSaveFailure:
    """覆盖 save() 的 OSError 分支。"""

    async def test_save_oserror_returns_false(self) -> None:
        storage = AsyncMock(spec=SessionStorage)
        storage.save = AsyncMock(side_effect=OSError("disk full"))
        mgr = SessionManager(storage=storage)
        mgr.start_session()
        result = await mgr.save()
        assert result is False


class TestAddThinking:
    """覆盖 add_thinking 的各分支。"""

    def test_add_thinking_to_existing_assistant(self) -> None:
        storage = AsyncMock(spec=SessionStorage)
        mgr = SessionManager(storage=storage)
        mgr.start_session()
        mgr.add_message("user", "hello")
        mgr.add_message("assistant", "response")
        mgr.add_thinking("thought1")
        mgr.add_thinking("thought2")
        # thinking 应被追加到最后一条 assistant 消息
        last = mgr._record["messages"][-1]  # type: ignore[index]
        assert last["thinking"] == "thought1thought2"

    def test_add_thinking_creates_assistant_if_none(self) -> None:
        storage = AsyncMock(spec=SessionStorage)
        mgr = SessionManager(storage=storage)
        mgr.start_session()
        mgr.add_thinking("initial thought")
        # 没有 assistant 消息时应创建一条
        msgs = mgr._record["messages"]  # type: ignore[index]
        assert len(msgs) == 1
        assert msgs[0]["role"] == "assistant"
        assert msgs[0]["thinking"] == "initial thought"
