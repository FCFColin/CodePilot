"""Goal Mode 命令处理器：/goal <描述>。"""

from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from codepilot.agent.goal_loop import GoalLoop
    from codepilot.commands._context import CommandContext


class GoalCommands:
    """Goal Mode 命令集合。"""

    def __init__(self, ctx: CommandContext, goal_loop: GoalLoop) -> None:
        self.ctx = ctx
        self._goal_loop = goal_loop

    async def handle_goal(self, arg: str) -> bool:
        """处理 /goal <描述> 命令。

        参数非空时进入 Goal Mode 持续自动执行。
        用户可 Ctrl+C 中断。
        """
        goal = arg.strip()
        if not goal:
            self.ctx.display.console.print(
                "[yellow]用法: /goal <目标描述>[/yellow]\n"
                "[dim]示例: /goal 实现用户认证模块，包括注册、登录、JWT 签发[/dim]"
            )
            return False

        self.ctx.display.console.print(
            f"[bold cyan]🎯 目标模式启动[/bold cyan]\n"
            f"[cyan]目标: {goal}[/cyan]\n"
            f"[dim]按 Ctrl+C 中断[/dim]"
        )

        try:
            result = await self._goal_loop.run(goal)
            if result:
                self.ctx.display.console.print(result)
        except Exception as e:
            self.ctx.display.console.print(f"[bold red]目标执行失败: {e}[/bold red]")

        return False


__all__ = ["GoalCommands"]
