"""基础 REPL 命令：/quit, /exit, /help, /config, /stats, /clear, /history, /undo。"""

from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from codepilot.app import App


class BasicCommands:
    """基础命令集合。"""

    def __init__(self, app: App) -> None:
        self.app = app

    async def handle_quit(self, arg: str) -> bool:
        """处理 /quit 和 /exit 命令。"""
        self.app.display.console.print("[dim]再见！[/dim]")
        return True

    async def handle_help(self, arg: str) -> bool:
        """处理 /help 命令。"""
        self.app.display.show_help()
        return False

    async def handle_config(self, arg: str) -> bool:
        """处理 /config 命令。"""
        self.app.display.show_config(self.app.config)
        return False

    async def handle_stats(self, arg: str) -> bool:
        """处理 /stats 命令。"""
        stats = self.app.context_manager.get_stats()
        self.app.display.show_stats(stats)
        return False

    async def handle_clear(self, arg: str) -> bool:
        """处理 /clear 命令。"""
        await self.app.context_manager.clear()
        self.app.display.console.print("[green]对话历史已清空[/green]")
        return False

    async def handle_history(self, arg: str) -> bool:
        """处理 /history 命令。"""
        self.app.display.show_history(self.app.context_manager.messages)
        return False

    async def handle_undo(self, arg: str) -> bool:
        """处理 /undo 命令。"""
        if self.app.git_manager.is_git_repo():
            git_success, git_message = await self.app.git_manager.undo_last_commit()
            if git_success:
                self.app.display.console.print(
                    f"[green]已撤销 Git 提交: {git_message}[/green]"
                )
                return False
        success, message = self.app.undo_tracker.undo()
        if success:
            self.app.display.console.print(f"[green]{message}[/green]")
        else:
            self.app.display.console.print(f"[yellow]{message}[/yellow]")
        return False


__all__ = ["BasicCommands"]
