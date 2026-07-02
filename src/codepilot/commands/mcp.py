"""MCP 命令：/mcp（显示 MCP 连接状态）。"""

from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from codepilot.app import App


class MCPCommands:
    """MCP 命令集合。"""

    def __init__(self, app: App) -> None:
        self.app = app

    async def handle_mcp_command(self, arg: str) -> bool:
        """处理 /mcp 命令，显示 MCP 连接状态。"""
        display = self.app.display
        if self.app.mcp_manager is None:
            display.console.print("[yellow]未配置 MCP 服务器[/yellow]")
            return False
        status = self.app.mcp_manager.get_status()
        lines = ["[cyan]MCP Server Status[/cyan]"]
        for name, info in status.get("servers", {}).items():
            connected = "connected" if info["connected"] else "disconnected"
            lines.append(f"  {name}: {connected} ({info['tools']} tools)")
        display.console.print("\n".join(lines))
        return False


__all__ = ["MCPCommands"]
