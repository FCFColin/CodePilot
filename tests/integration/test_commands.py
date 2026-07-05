"""Commands 集成测试 — 使用 mock CommandContext 验证所有命令处理逻辑。

覆盖：basic.py 的所有命令（quit/help/config/stats/clear/history/undo）、
commands/provider.py、commands/security.py、commands/session.py、commands/plan.py。
"""

from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock

import pytest

from codepilot.commands.basic import BasicCommands
from codepilot.commands.plan import PlanCommands
from codepilot.commands.provider import ProviderCommands
from codepilot.commands.security import SecurityCommands
from codepilot.commands.session import SessionCommands


@pytest.fixture
def mock_ctx() -> MagicMock:
    ctx = MagicMock()
    ctx.display = MagicMock()
    ctx.display.console = MagicMock()
    ctx.display.show_help = MagicMock()
    ctx.display.show_config = MagicMock()
    ctx.display.show_stats = MagicMock()
    ctx.display.show_history = MagicMock()
    ctx.context_manager = MagicMock()
    ctx.context_manager.get_stats.return_value = {
        "total_tokens": 1000, "max_tokens": 120000,
        "utilization": 0.008, "message_count": 5,
        "compression_count": 1,
    }
    ctx.context_manager.clear = AsyncMock()
    ctx.context_manager.messages = []
    ctx.git_manager = MagicMock()
    ctx.git_manager.is_git_repo.return_value = False
    ctx.undo_tracker = MagicMock()
    ctx.undo_tracker.undo.return_value = (True, "已恢复")
    ctx.config = MagicMock()
    ctx.provider_manager = MagicMock()
    ctx.session_manager = MagicMock()
    ctx.approval = MagicMock()
    return ctx


class TestBasicCommands:
    """基础命令集成测试。"""

    @pytest.mark.asyncio
    async def test_quit(self, mock_ctx: MagicMock) -> None:
        cmd = BasicCommands(mock_ctx)
        result = await cmd.handle_quit("")
        assert result is True

    @pytest.mark.asyncio
    async def test_help(self, mock_ctx: MagicMock) -> None:
        cmd = BasicCommands(mock_ctx)
        result = await cmd.handle_help("")
        assert result is False
        mock_ctx.display.show_help.assert_called_once()

    @pytest.mark.asyncio
    async def test_config(self, mock_ctx: MagicMock) -> None:
        cmd = BasicCommands(mock_ctx)
        result = await cmd.handle_config("")
        assert result is False
        mock_ctx.display.show_config.assert_called_once()

    @pytest.mark.asyncio
    async def test_stats(self, mock_ctx: MagicMock) -> None:
        cmd = BasicCommands(mock_ctx)
        result = await cmd.handle_stats("")
        assert result is False
        mock_ctx.display.show_stats.assert_called_once()

    @pytest.mark.asyncio
    async def test_clear(self, mock_ctx: MagicMock) -> None:
        cmd = BasicCommands(mock_ctx)
        result = await cmd.handle_clear("")
        assert result is False
        mock_ctx.context_manager.clear.assert_called_once()

    @pytest.mark.asyncio
    async def test_history(self, mock_ctx: MagicMock) -> None:
        cmd = BasicCommands(mock_ctx)
        result = await cmd.handle_history("")
        assert result is False
        mock_ctx.display.show_history.assert_called_once_with([])

    @pytest.mark.asyncio
    async def test_undo_no_git(self, mock_ctx: MagicMock) -> None:
        cmd = BasicCommands(mock_ctx)
        result = await cmd.handle_undo("")
        assert result is False
        mock_ctx.undo_tracker.undo.assert_called_once()

    @pytest.mark.asyncio
    async def test_undo_with_git(self, mock_ctx: MagicMock) -> None:
        mock_ctx.git_manager.is_git_repo.return_value = True
        mock_ctx.git_manager.undo_last_commit = AsyncMock(return_value=(True, "reverted"))
        cmd = BasicCommands(mock_ctx)
        result = await cmd.handle_undo("")
        assert result is False
        mock_ctx.git_manager.undo_last_commit.assert_called_once()


class TestPlanCommands:
    """计划命令集成测试。"""

    @pytest.mark.asyncio
    async def test_plan_status(self, mock_ctx: MagicMock) -> None:
        from codepilot.tools._impl.plan_tool import PlanTool
        PlanTool.clear_plan()
        cmd = PlanCommands(mock_ctx)
        result = await cmd.handle_plan_command("")
        assert result is False


class TestProviderCommands:
    """Provider 命令集成测试。"""

    @pytest.mark.asyncio
    async def test_switch_model(self, mock_ctx: MagicMock) -> None:
        from codepilot.app_commands import SlashCommandHandler
        handler = SlashCommandHandler(mock_ctx)
        # Mock the provider management
        mock_ctx.recreate_provider_and_loop = AsyncMock()
        mock_ctx.config.providers = {"sensenova": MagicMock()}
        mock_ctx.config.provider = "sensenova"
        result = await handler.handle("/model sensenova-6.7-flash-lite")
        assert result is not None


class TestSecurityCommands:
    """安全命令集成测试。"""

    @pytest.mark.asyncio
    async def test_approve_toggle(self, mock_ctx: MagicMock, monkeypatch) -> None:
        mock_ctx.approval.is_yolo_mode.return_value = False
        mock_ctx.approval.enable_yolo_mode = MagicMock()
        monkeypatch.setattr("builtins.input", lambda prompt="": "y")
        cmd = SecurityCommands(mock_ctx)
        result = await cmd.handle_approve_command("")
        assert result is False


class TestSessionCommands:
    """会话命令集成测试。"""

    @pytest.mark.asyncio
    async def test_list_sessions(self, mock_ctx: MagicMock) -> None:
        mock_ctx.session_storage = MagicMock()
        mock_ctx.session_storage.list_sessions = AsyncMock(return_value=[{"session_id": "s1"}])
        mock_ctx.display.show_sessions = MagicMock()
        cmd = SessionCommands(mock_ctx)
        result = await cmd.handle_sessions("")
        assert result is False
