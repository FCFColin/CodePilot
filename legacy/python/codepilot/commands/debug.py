"""调试命令：/debug（控制调试模式）。"""

from __future__ import annotations

import logging
from typing import TYPE_CHECKING

from codepilot.logging_config import setup_logging

if TYPE_CHECKING:
    from codepilot.commands._context import CommandContext


class DebugCommands:
    """调试命令集合。"""

    def __init__(self, ctx: CommandContext) -> None:
        self.ctx = ctx

    async def handle_debug_command(self, arg: str) -> bool:
        """处理 /debug 命令，控制调试模式。"""
        display = self.ctx.display
        subcmd = arg.strip().lower()

        if subcmd == "on":
            setup_logging(verbose=True)
            display.console.print("[green]Debug mode enabled[/green]")
        elif subcmd == "off":
            setup_logging(verbose=False)
            display.console.print("[green]Debug mode disabled[/green]")
        elif subcmd == "context":
            stats = self.ctx.context_manager.get_stats()
            display.console.print(
                f"[cyan]Debug Context[/cyan]\n"
                f"  消息数: {stats['message_count']}\n"
                f"  Token 数: {stats['total_tokens']}/{stats['max_tokens']}\n"
                f"  利用率: {stats['utilization']:.1%}\n"
                f"  压缩次数: {stats['compression_count']}"
            )
        elif subcmd == "tools":
            tools = self.ctx.tool_registry.list_tools()
            tool_lines = "\n".join(f"  - {t.name}" for t in tools)
            display.console.print(f"[cyan]Debug Tools[/cyan]\n{tool_lines}")
        else:
            status = "on" if logging.getLogger().level <= logging.DEBUG else "off"
            display.console.print(f"[cyan]Debug mode: {status}[/cyan]")
            display.console.print("[dim]用法: /debug [on|off|context|tools][/dim]")
        return False


__all__ = ["DebugCommands"]
