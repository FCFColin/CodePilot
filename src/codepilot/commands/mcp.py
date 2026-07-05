"""MCP 命令：/mcp（显示 MCP 连接状态）。"""

from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from codepilot.commands._context import CommandContext


class MCPCommands:
    """MCP 命令集合。"""

    def __init__(self, ctx: CommandContext) -> None:
        self.ctx = ctx

    async def handle_mcp_command(self, arg: str) -> bool:
        """处理 /mcp 命令。

        子命令:
            /mcp status          — 显示服务器状态（默认）
            /mcp connect <name>  — 连接指定服务器
            /mcp disconnect <name> — 断开指定服务器
            /mcp reconnect [name] — 重新连接（所有或指定）
            /mcp list            — 列出所有可用工具
        """
        display = self.ctx.display
        if self.ctx.mcp_manager is None:
            display.console.print("[yellow]未配置 MCP 服务器[/yellow]")
            return False

        parts = arg.strip().split()
        if not parts or parts[0] in ("status", ""):
            return await self._show_status()

        subcmd = parts[0]
        if subcmd == "connect" and len(parts) >= 2:
            return await self._connect_server(parts[1])
        elif subcmd == "disconnect" and len(parts) >= 2:
            return await self._disconnect_server(parts[1])
        elif subcmd == "reconnect":
            target = parts[1] if len(parts) >= 2 else None
            return await self._reconnect(target)
        elif subcmd == "list":
            return await self._list_tools()
        else:
            display.console.print(f"[yellow]未知子命令: {subcmd}")
            display.console.print("[yellow]可用: status, connect <name>, disconnect <name>, reconnect [name], list")
            return False

    async def _show_status(self) -> bool:
        """显示所有服务器状态。"""
        display = self.ctx.display
        status = self.ctx.mcp_manager.get_status()
        lines = ["[cyan]MCP Server Status[/cyan]"]
        for name, info in status.get("servers", {}).items():
            connected = "connected" if info["connected"] else "disconnected"
            lines.append(f"  {name}: {connected} ({info['tools']} tools)")
        display.console.print("\n".join(lines))
        return False

    async def _connect_server(self, name: str) -> bool:
        """连接指定服务器。"""
        display = self.ctx.display
        mgr = self.ctx.mcp_manager
        if name in mgr.server_configs:
            display.console.print(f"[yellow]正在连接服务器: {name}[/yellow]")
            success = await mgr.add_server(name, mgr.server_configs[name])
        else:
            display.console.print(f"[red]未找到服务器配置: {name}[/red]")
            return False
        if success:
            display.console.print(f"[green]服务器 {name} 连接成功[/green]")
        else:
            display.console.print(f"[red]服务器 {name} 连接失败[/red]")
        return False

    async def _disconnect_server(self, name: str) -> bool:
        """断开指定服务器。"""
        display = self.ctx.display
        success = await self.ctx.mcp_manager.disconnect(name)
        if success:
            display.console.print(f"[green]服务器 {name} 已断开[/green]")
        else:
            display.console.print(f"[yellow]服务器 {name} 未连接[/yellow]")
        return False

    async def _reconnect(self, target: str | None) -> bool:
        """重新连接失败服务器。"""
        display = self.ctx.display
        if target:
            success = await self.ctx.mcp_manager.reconnect(target)
            if success:
                display.console.print(f"[green]服务器 {target} 重新连接成功[/green]")
            else:
                display.console.print(f"[red]服务器 {target} 重新连接失败或不在失败列表中[/red]")
        else:
            count = await self.ctx.mcp_manager.reconnect_all()
            display.console.print(f"[green]重新连接了 {count} 个服务器[/green]")
        return False

    async def _list_tools(self) -> bool:
        """列出所有 MCP 工具，按服务器分组。"""
        display = self.ctx.display
        mgr = self.ctx.mcp_manager
        all_tools = mgr.get_all_tools()
        if not all_tools:
            display.console.print("[yellow]没有可用的 MCP 工具[/yellow]")
            return False
        by_server: dict[str, list[str]] = {}
        for tool in all_tools:
            server = tool.get("server", "unknown")
            name = tool.get("original_name", tool.get("name", "?"))
            desc = tool.get("description", "")
            by_server.setdefault(server, []).append(f"  {name}: {desc[:60]}" if desc else f"  {name}")
        lines = ["[cyan]MCP 可用工具[/cyan]"]
        for server, tools in by_server.items():
            lines.append(f"  [bold]{server}[/bold] ({len(tools)} 个工具):")
            lines.extend(tools)
        display.console.print("\n".join(lines))
        return False


__all__ = ["MCPCommands"]
