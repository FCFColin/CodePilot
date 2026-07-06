"""基础 REPL 命令：/quit, /exit, /help, /config, /stats, /clear, /history, /undo。"""

from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from codepilot.commands._context import CommandContext


class BasicCommands:
    """基础命令集合。"""

    def __init__(self, ctx: CommandContext) -> None:
        self.ctx = ctx

    async def handle_quit(self, arg: str) -> bool:
        """处理 /quit 和 /exit 命令。"""
        self.ctx.display.console.print("[dim]再见！[/dim]")
        return True

    async def handle_help(self, arg: str) -> bool:
        """处理 /help 命令。"""
        self.ctx.display.show_help()
        return False

    async def handle_config(self, arg: str) -> bool:
        """处理 /config 命令。"""
        self.ctx.display.show_config(self.ctx.config)
        return False

    async def handle_stats(self, arg: str) -> bool:
        """处理 /stats 命令。"""
        stats = self.ctx.context_manager.get_stats()
        self.ctx.display.show_stats(stats)
        return False

    async def handle_clear(self, arg: str) -> bool:
        """处理 /clear 命令。"""
        await self.ctx.context_manager.clear()
        self.ctx.display.console.print("[green]对话历史已清空[/green]")
        return False

    async def handle_history(self, arg: str) -> bool:
        """处理 /history 命令。"""
        self.ctx.display.show_history(self.ctx.context_manager.messages)
        return False

    async def handle_undo(self, arg: str) -> bool:
        """处理 /undo 命令。"""
        if self.ctx.git_manager.is_git_repo():
            git_success, git_message = await self.ctx.git_manager.undo_last_commit()
            if git_success:
                self.ctx.display.console.print(
                    f"[green]已撤销 Git 提交: {git_message}[/green]"
                )
                return False
        success, message = self.ctx.undo_tracker.undo()
        if success:
            self.ctx.display.console.print(f"[green]{message}[/green]")
        else:
            self.ctx.display.console.print(f"[yellow]{message}[/yellow]")
        return False


    async def handle_agent_command(self, args: str) -> bool:
        """处理 /agent 命令：列出和切换 agent。"""
        parts = args.strip().split(None, 1)
        cmd = parts[0].lower() if parts else "list"
        agent_name = parts[1].strip() if len(parts) > 1 else ""

        if cmd == "list":
            agents = self.ctx.agent_registry.list()
            lines = ["[cyan]可用 Agent:[/cyan]"]
            for a in agents:
                current = ""
                if self.ctx.agent_loop._mode_config.name == a.name:
                    current = " ← 当前"
                lines.append(f"  [bold]{a.name}[/bold] - {a.description}{current}")
            self.ctx.display.console.print("\n".join(lines))
            return False

        if cmd == "use" and agent_name:
            agent_info = self.ctx.agent_registry.get(agent_name)
            if agent_info is None:
                self.ctx.display.console.print(
                    f"[yellow]Agent '{agent_name}' 不存在。使用 /agent list 查看可用 Agent。[/yellow]"
                )
                return False
            mode_config = self.ctx.agent_registry.to_mode_config(agent_info)
            self.ctx.agent_loop.switch_mode(mode_config)
            self.ctx.display.console.print(
                f"[green]已切换到 Agent: [bold]{agent_name}[/bold][/green]"
            )
            return False

        self.ctx.display.console.print(
            "[yellow]用法: /agent list | /agent use <name>[/yellow]"
        )
        return False

    async def handle_code_command(self, arg: str) -> bool:
        """处理 /code 命令：切换到编码（读写）模式。"""
        from codepilot.agent.pipeline import ACT_MODE

        self.ctx.agent_loop.switch_mode(ACT_MODE)
        self.ctx.display.console.print(
            "[green]已切换到 [bold]编码模式[/bold]。全部工具可用。[/green]"
        )
        return False

    async def handle_ask_command(self, arg: str) -> bool:
        """处理 /ask 命令：切换到问答（只读）模式。"""
        from codepilot.agent.pipeline import ASK_MODE

        self.ctx.agent_loop.switch_mode(ASK_MODE)
        self.ctx.display.console.print(
            "[green]已切换到 [bold]问答模式[/bold]。仅只读工具可用。使用 /code 恢复。[/green]"
        )
        return False

    async def handle_mode_command(self, arg: str) -> bool:
        """处理 /mode 命令：切换 agent 模式。"""
        from codepilot.agent.pipeline import ACT_MODE, ASK_MODE, PLAN_MODE

        mode = arg.strip().lower()
        if not mode:
            current = self.ctx.agent_loop._mode_config.name
            self.ctx.display.console.print(
                f"[cyan]当前模式: {current}[/cyan]\n"
                f"[dim]使用 /code 编码模式, /ask 问答模式, /mode plan 计划模式[/dim]"
            )
            return False

        if mode == "plan":
            self.ctx.agent_loop.switch_mode(PLAN_MODE)
            self.ctx.display.console.print(
                "[green]已切换到 [bold]计划模式[/bold]。仅只读工具可用。使用 /code 恢复。[/green]"
            )
        elif mode == "ask":
            self.ctx.agent_loop.switch_mode(ASK_MODE)
            self.ctx.display.console.print(
                "[green]已切换到 [bold]问答模式[/bold]。仅只读工具可用。使用 /code 恢复。[/green]"
            )
        elif mode == "code" or mode == "act":
            self.ctx.agent_loop.switch_mode(ACT_MODE)
            self.ctx.display.console.print(
                "[green]已切换到 [bold]编码模式[/bold]。全部工具可用。[/green]"
            )
        else:
            self.ctx.display.console.print(
                f"[yellow]未知模式 '{mode}'。支持: code, ask, plan[/yellow]"
            )
        return False


__all__ = ["BasicCommands"]
