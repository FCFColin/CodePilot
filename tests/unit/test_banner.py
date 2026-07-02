"""banner 模块单元测试。

覆盖：_get_provider_display、_get_security_display、_get_context_display、show_banner。
通过 mock Config 和 StringIO 验证输出内容。
"""

from __future__ import annotations

from io import StringIO

import pytest
from rich.console import Console

from codepilot.ui.banner import (
    _get_context_display,
    _get_provider_display,
    _get_security_display,
    show_banner,
)


@pytest.fixture
def mock_config() -> object:
    """创建 mock Config 对象。"""
    class MockThinking:
        enabled = False

    class MockProviderCfg:
        model = "deepseek-coder"
        api_key = "test-key"
        base_url = "https://api.example.com"
        max_tokens = 4096
        temperature = 0.7
        thinking = MockThinking()

    class MockSecurity:
        workspace_root = "/home/user/project"
        require_approval_for = ["shell_exec", "file_write"]
        allowed_dirs = []
        auto_approve_read = True
        command_whitelist_mode = False

    class MockContext:
        max_tokens = 120000
        compression_threshold = 0.7
        critical_threshold = 0.9
        preserve_recent_turns = 5
        compression_strategy = "hybrid"
        save_full_history = True

    class MockUI:
        theme = "monokai"
        show_token_usage = True
        show_cost_estimate = True
        show_tool_calls = True
        show_thinking = True
        max_diff_lines = 50

    class MockConfig:
        provider = "deepseek"
        providers = {"deepseek": MockProviderCfg()}
        security = MockSecurity()
        context = MockContext()
        ui = MockUI()

    return MockConfig()


class TestGetProviderDisplay:
    """Provider 显示文本。"""

    def test_known_provider(self, mock_config) -> None:
        result = _get_provider_display(mock_config)
        assert "DeepSeek" in result
        assert "deepseek-coder" in result

    def test_unknown_provider(self, mock_config) -> None:
        mock_config.provider = "custom-llm"
        mock_config.providers["custom-llm"] = mock_config.providers["deepseek"]
        result = _get_provider_display(mock_config)
        assert "Custom-llm" in result


class TestGetSecurityDisplay:
    """安全状态显示文本。"""

    def test_approval_on(self, mock_config) -> None:
        result = _get_security_display(mock_config)
        assert "Sandbox ON" in result
        assert "Approval ON" in result

    def test_approval_off(self, mock_config) -> None:
        mock_config.security.require_approval_for = []
        result = _get_security_display(mock_config)
        assert "Sandbox ON" in result
        assert "Approval OFF" in result


class TestGetContextDisplay:
    """上下文配置显示文本。"""

    def test_normal_config(self, mock_config) -> None:
        result = _get_context_display(mock_config)
        assert "120K tokens" in result
        assert "70%" in result

    def test_zero_max_tokens(self, mock_config) -> None:
        mock_config.context.max_tokens = 0
        result = _get_context_display(mock_config)
        assert "0K tokens" in result


class TestShowBanner:
    """show_banner 输出验证。"""

    def test_banner_contains_ascii_art(self, mock_config) -> None:
        console = Console(file=StringIO())
        show_banner(mock_config, console=console)
        output = console.file.getvalue()
        assert "CODEPILOT" in output or "CodePilot" in output or "█" in output

    def test_banner_contains_version(self, mock_config) -> None:
        console = Console(file=StringIO())
        show_banner(mock_config, console=console)
        output = console.file.getvalue()
        assert "0.2.0" in output

    def test_banner_contains_provider(self, mock_config) -> None:
        console = Console(file=StringIO())
        show_banner(mock_config, console=console)
        output = console.file.getvalue()
        assert "DeepSeek" in output

    def test_banner_contains_workspace(self, mock_config) -> None:
        console = Console(file=StringIO())
        show_banner(mock_config, console=console)
        output = console.file.getvalue()
        assert "/home/user/project" in output

    def test_banner_contains_security(self, mock_config) -> None:
        console = Console(file=StringIO())
        show_banner(mock_config, console=console)
        output = console.file.getvalue()
        assert "Sandbox" in output
        assert "Approval" in output

    def test_banner_contains_commands(self, mock_config) -> None:
        console = Console(file=StringIO())
        show_banner(mock_config, console=console)
        output = console.file.getvalue()
        assert "/help" in output
        assert "/quit" in output

    def test_default_console(self, mock_config) -> None:
        show_banner(mock_config)