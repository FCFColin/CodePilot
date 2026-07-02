"""_slash 显示模块单元测试。

覆盖：show_stats、show_config、show_history、show_help、show_sessions。
通过 mock 对象和 StringIO 验证输出内容。
"""

from __future__ import annotations

from io import StringIO
from unittest.mock import Mock

import pytest
from rich.console import Console

from codepilot.ui._slash import (
    show_config,
    show_help,
    show_history,
    show_sessions,
    show_stats,
)


@pytest.fixture
def console() -> Console:
    return Console(file=StringIO())


@pytest.fixture
def mock_config() -> Mock:
    cfg = Mock()
    cfg.provider = "deepseek"

    class MockSecret:
        def get_secret_value(self):
            return "sk-test1234567890"

    cfg.providers = {
        "deepseek": Mock(
            model="deepseek-coder",
            api_key=MockSecret(),
            base_url="https://api.example.com",
            max_tokens=4096,
            temperature=0.7,
            thinking=Mock(enabled=False),
        )
    }
    cfg.security = Mock(
        workspace_root="/home/user/project",
        allowed_dirs=[],
        require_approval_for=["shell_exec", "file_write"],
        auto_approve_read=True,
        command_whitelist_mode=False,
    )
    cfg.context = Mock(
        max_tokens=120000,
        compression_threshold=0.7,
        critical_threshold=0.9,
        preserve_recent_turns=5,
        compression_strategy="hybrid",
        save_full_history=True,
    )
    cfg.ui = Mock(
        theme="monokai",
        show_token_usage=True,
        show_cost_estimate=True,
        show_tool_calls=True,
        show_thinking=True,
        max_diff_lines=50,
    )
    return cfg


class TestShowStats:
    """会话统计显示。"""

    def test_normal_stats(self, console: Console) -> None:
        stats = {
            "total_tokens": 5000,
            "max_tokens": 120000,
            "utilization": 0.0417,
            "message_count": 10,
            "compression_count": 2,
        }
        show_stats(stats, 4000, 1000, "deepseek-coder", console)
        output = console.file.getvalue()
        assert "5,000" in output
        assert "4.2%" in output or "4.17%" in output
        assert "10" in output
        assert "2" in output

    def test_zero_stats(self, console: Console) -> None:
        stats = {
            "total_tokens": 0,
            "max_tokens": 0,
            "utilization": 0.0,
            "message_count": 0,
            "compression_count": 0,
        }
        show_stats(stats, 0, 0, "test-model", console)
        output = console.file.getvalue()
        assert "0" in output


class TestShowConfig:
    """配置显示。"""

    def test_shows_key_config_values(self, console: Console, mock_config: Mock) -> None:
        show_config(mock_config, console)
        output = console.file.getvalue()
        assert "deepseek" in output
        assert "deepseek-coder" in output
        assert "https://api.example.com" in output
        assert "/home/user/project" in output
        assert "120000" in output
        assert "0.7" in output
        assert "monokai" in output


class TestShowHistory:
    """对话历史显示。"""

    def test_empty_history(self, console: Console) -> None:
        show_history([], console)
        output = console.file.getvalue()
        assert "无对话历史" in output

    def test_text_messages(self, console: Console) -> None:
        from codepilot.providers.base import Message
        messages = [
            Message(role="user", content="hello"),
            Message(role="assistant", content="world"),
        ]
        show_history(messages, console)
        output = console.file.getvalue()
        assert "hello" in output
        assert "world" in output
        assert "2 条消息" in output

    def test_list_content_messages(self, console: Console) -> None:
        from codepilot.providers.base import Message
        messages = [
            Message(role="user", content=[{"type": "text", "text": "hello"}]),
            Message(
                role="assistant",
                content=[
                    {"type": "tool_use", "name": "read_file"},
                    {"type": "text", "text": "done"},
                ],
            ),
        ]
        show_history(messages, console)
        output = console.file.getvalue()
        assert "hello" in output
        assert "tool_use" in output

    def test_dict_content_messages(self, console: Console) -> None:
        from codepilot.providers.base import Message
        messages = [
            Message(role="user", content={"custom": "data"}),
        ]
        show_history(messages, console)
        output = console.file.getvalue()
        assert "custom" in output

    def test_truncated_long_text(self, console: Console) -> None:
        from codepilot.providers.base import Message
        long_text = "a" * 200
        messages = [Message(role="user", content=long_text)]
        show_history(messages, console)
        output = console.file.getvalue()
        assert "..." in output

    def test_role_styles(self, console: Console) -> None:
        from codepilot.providers.base import Message
        messages = [
            Message(role="user", content="user msg"),
            Message(role="assistant", content="assistant msg"),
            Message(role="tool", content="tool result"),
            Message(role="system", content="system prompt"),
        ]
        show_history(messages, console)
        output = console.file.getvalue()
        for role in ("user", "assistant", "tool", "system"):
            assert role in output


class TestShowHelp:
    """帮助信息显示。"""

    def test_contains_all_commands(self, console: Console) -> None:
        show_help(console)
        output = console.file.getvalue()
        for cmd in ("/help", "/config", "/stats", "/clear", "/compact", "/history",
                     "/model", "/provider", "/approve", "/undo", "/rollback",
                     "/plan", "/sessions", "/export", "/debug", "/cost", "/quit"):
            assert cmd in output


class TestShowSessions:
    """会话列表显示。"""

    def test_empty_sessions(self, console: Console) -> None:
        show_sessions([], console)
        output = console.file.getvalue()
        assert "无历史会话" in output

    def test_normal_sessions(self, console: Console) -> None:
        sessions = [
            {
                "session_id": "abc-123",
                "start_time": "2024-01-01T10:00:00.000Z",
                "messages": [{"role": "user"}, {"role": "assistant"}, {"role": "user"}],
                "token_usage": {"total": 1500},
            },
            {
                "session_id": "def-456",
                "start_time": "2024-01-02T11:00:00.000Z",
                "messages": [{"role": "user"}],
                "token_usage": {"total": 500},
            },
        ]
        show_sessions(sessions, console)
        output = console.file.getvalue()
        assert "abc-123" in output
        assert "def-456" in output
        assert "2" in output  # 2 sessions
        assert "1500" in output
        assert "500" in output