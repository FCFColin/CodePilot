"""commands/mcp 和 commands/debug 单元测试。

通过 mock App 对象验证命令处理逻辑。
"""

from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock, Mock

import pytest

from codepilot.commands.debug import DebugCommands
from codepilot.commands.mcp import MCPCommands


class TestMCPCommands:
    """MCP 命令。"""

    @pytest.mark.asyncio
    async def test_no_mcp_manager(self) -> None:
        app = Mock()
        app.mcp_manager = None
        app.display = Mock()
        app.display.console = Mock()

        cmd = MCPCommands(app)
        result = await cmd.handle_mcp_command("")
        assert result is False
        app.display.console.print.assert_called_once()

    @pytest.mark.asyncio
    async def test_with_connected_servers(self) -> None:
        app = Mock()
        app.mcp_manager = Mock()
        app.mcp_manager.get_status.return_value = {
            "servers": {
                "server1": {"connected": True, "tools": 3},
                "server2": {"connected": False, "tools": 0},
            }
        }
        app.display = Mock()
        app.display.console = Mock()

        cmd = MCPCommands(app)
        result = await cmd.handle_mcp_command("")
        assert result is False
        output = app.display.console.print.call_args[0][0]
        assert "server1" in output
        assert "connected" in output
        assert "server2" in output
        assert "disconnected" in output


class TestDebugCommands:
    """调试命令。"""

    @pytest.mark.asyncio
    async def test_debug_on(self) -> None:
        app = Mock()
        app.display = Mock()
        app.display.console = Mock()

        cmd = DebugCommands(app)
        result = await cmd.handle_debug_command("on")
        assert result is False

    @pytest.mark.asyncio
    async def test_debug_off(self) -> None:
        app = Mock()
        app.display = Mock()
        app.display.console = Mock()

        cmd = DebugCommands(app)
        result = await cmd.handle_debug_command("off")
        assert result is False

    @pytest.mark.asyncio
    async def test_debug_context(self) -> None:
        app = Mock()
        app.display = Mock()
        app.display.console = Mock()
        app.context_manager = Mock()
        app.context_manager.get_stats.return_value = {
            "message_count": 5,
            "total_tokens": 3000,
            "max_tokens": 120000,
            "utilization": 0.025,
            "compression_count": 1,
        }

        cmd = DebugCommands(app)
        result = await cmd.handle_debug_command("context")
        assert result is False
        app.display.console.print.assert_called_once()

    @pytest.mark.asyncio
    async def test_debug_tools(self) -> None:
        app = Mock()
        app.display = Mock()
        app.display.console = Mock()
        app.tool_registry = Mock()
        tool1 = Mock()
        tool1.name = "read_file"
        tool2 = Mock()
        tool2.name = "write_file"
        app.tool_registry.list_tools.return_value = [tool1, tool2]

        cmd = DebugCommands(app)
        result = await cmd.handle_debug_command("tools")
        assert result is False
        output = app.display.console.print.call_args[0][0]
        assert "read_file" in output
        assert "write_file" in output

    @pytest.mark.asyncio
    async def test_invalid_subcommand(self) -> None:
        app = Mock()
        app.display = Mock()
        app.display.console = Mock()

        cmd = DebugCommands(app)
        result = await cmd.handle_debug_command("invalid")
        assert result is False
        assert app.display.console.print.call_count == 2