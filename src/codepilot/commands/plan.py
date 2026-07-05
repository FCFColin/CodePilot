"""计划命令：/plan（显示当前执行计划）。"""

from __future__ import annotations

from typing import TYPE_CHECKING

from codepilot.tools._impl.plan_tool import PlanTool

if TYPE_CHECKING:
    from codepilot.commands._context import CommandContext


class PlanCommands:
    """计划命令集合。"""

    def __init__(self, ctx: CommandContext) -> None:
        self.ctx = ctx

    async def handle_plan_command(self, arg: str) -> bool:
        """处理 /plan 命令，显示当前执行计划。"""
        plan = PlanTool.get_current_plan()
        if plan is None:
            self.ctx.display.console.print("[yellow]当前没有活跃的执行计划[/yellow]")
        else:
            tool = PlanTool()
            status = tool._get_status()
            self.ctx.display.console.print(status)
        return False


__all__ = ["PlanCommands"]
