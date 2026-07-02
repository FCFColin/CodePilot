"""SlashCommandHandler 单元测试。

覆盖路由分发、未知命令、__getattr__ 委托、/cost 命令。
"""

from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from codepilot.app_commands import SlashCommandHandler


@pytest.fixture
def mock_app() -> MagicMock:
    app = MagicMock()
    app.display = AsyncMock()
    app.display.console = MagicMock()
    app._cost_tracker = MagicMock()
    app._cost_tracker.format_report.return_value = "cost report"
    return app


@pytest.fixture
def handler(mock_app: MagicMock) -> SlashCommandHandler:
    return SlashCommandHandler(mock_app)


class TestSlashCommandHandler:
    """SlashCommandHandler 路由测试。"""

    @pytest.mark.parametrize(
        "cmd,expected_handler",
        [
            ("/quit", "handle_quit"),
            ("/exit", "handle_quit"),
            ("/help", "handle_help"),
            ("/config", "handle_config"),
            ("/stats", "handle_stats"),
            ("/clear", "handle_clear"),
            ("/compact", "handle_compact"),
            ("/history", "handle_history"),
            ("/model", "handle_model_command"),
            ("/provider", "handle_provider_command"),
            ("/providers", "handle_providers_command"),
            ("/approve", "handle_approve_command"),
            ("/rollback", "handle_rollback_command"),
            ("/plan", "handle_plan_command"),
            ("/undo", "handle_undo"),
            ("/sessions", "handle_sessions"),
            ("/cost", "handle_cost"),
            ("/export", "handle_export_command"),
            ("/debug", "handle_debug_command"),
            ("/mcp", "handle_mcp_command"),
            ("/memory", "handle_memory_command"),
        ],
    )
    async def test_all_slash_commands_routed(
        self, handler: SlashCommandHandler, cmd: str, expected_handler: str
    ) -> None:
        with patch.object(handler, expected_handler, new=AsyncMock(return_value=True)):
            result = await handler.handle(cmd)
            assert result is True

    async def test_unknown_command_returns_false(self, handler: SlashCommandHandler) -> None:
        result = await handler.handle("/unknown_cmd_xyz")
        assert result is False
        handler.app.display.on_error.assert_called_once()

    async def test_command_with_argument(self, handler: SlashCommandHandler) -> None:
        async def mock_handle_model(_arg: str) -> bool:
            assert _arg == "gpt-4"
            return True
        with patch.object(handler, "handle_model_command", new=mock_handle_model):
            result = await handler.handle("/model gpt-4")
            assert result is True

    async def test_empty_command_returns_false(self, handler: SlashCommandHandler) -> None:
        result = await handler.handle("")
        assert result is False

    async def test_whitespace_command_returns_false(self, handler: SlashCommandHandler) -> None:
        result = await handler.handle("   ")
        assert result is False

    async def test_cost_command(self, handler: SlashCommandHandler) -> None:
        result = await handler.handle("/cost")
        assert result is False
        handler.app._cost_tracker.format_report.assert_called_once()
        handler.app.display.console.print.assert_called_once()


class TestGetAttr:
    """__getattr__ 委托测试。"""

    def test_getattr_delegates_to_sub_command(self, mock_app: MagicMock) -> None:
        handler = SlashCommandHandler(mock_app)
        impl = handler.handle_quit
        assert callable(impl)

    def test_getattr_unknown_raises(self, mock_app: MagicMock) -> None:
        handler = SlashCommandHandler(mock_app)
        with pytest.raises(AttributeError):
            _ = handler.nonexistent_method

    def test_getattr_unmapped_name_raises(self, mock_app: MagicMock) -> None:
        handler = SlashCommandHandler(mock_app)
        with pytest.raises(AttributeError):
            _ = handler.handle_nonexistent