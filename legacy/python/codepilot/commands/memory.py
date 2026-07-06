"""记忆命令：/memory（管理跨会话记忆）。"""

from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from codepilot.commands._context import CommandContext


class MemoryCommands:
    """记忆命令集合。"""

    def __init__(self, ctx: CommandContext) -> None:
        self.ctx = ctx

    async def handle_memory_command(self, arg: str) -> bool:
        """处理 /memory 命令，管理跨会话记忆。"""
        display = self.ctx.display
        if self.ctx.memory_manager is None:
            display.console.print("[yellow]记忆系统未初始化[/yellow]")
            return False
        subcmd = arg.strip().lower()
        if subcmd.startswith("add "):
            text = arg.strip()[4:].strip()
            if text:
                self.ctx.memory_manager.save_project_memory(text)
                display.console.print(f"[green]已保存记忆: {text[:50]}[/green]")
            else:
                display.console.print("[yellow]请输入记忆内容[/yellow]")
        elif subcmd == "clear":
            self.ctx.memory_manager.clear_all_memories()
            display.console.print("[green]所有记忆已清除[/green]")
        else:
            memories = self.ctx.memory_manager.list_memories()
            lines = ["[cyan]Memory[/cyan]"]
            if memories["project"]:
                lines.append("  Project:")
                for i, m in enumerate(memories["project"]):
                    lines.append(f"    [{i}] {m}")
            if memories["global"]:
                lines.append("  Global:")
                for i, m in enumerate(memories["global"]):
                    lines.append(f"    [{i}] {m.get('text', '')}")
            if not memories["project"] and not memories["global"]:
                lines.append("  (empty)")
            lines.append("[dim]用法: /memory add <text> | /memory clear[/dim]")
            display.console.print("\n".join(lines))
        return False


__all__ = ["MemoryCommands"]
