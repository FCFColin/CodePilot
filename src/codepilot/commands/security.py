"""安全命令：/approve（YOLO 模式切换）。"""

from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from codepilot.commands._context import CommandContext

_DEFAULT_APPROVAL_OPS: list[str] = []  # 由 app_commands.py 注入


class SecurityCommands:
    """安全命令集合。"""

    def __init__(self, ctx: CommandContext) -> None:
        self.ctx = ctx

    async def handle_approve_command(self, arg: str) -> bool:
        """处理 /approve 命令，切换 YOLO 模式。"""
        display = self.ctx.display
        audit_logger = self.ctx.audit_logger
        if self.ctx.approval.is_yolo_mode():
            self.ctx.approval.disable_yolo_mode(_DEFAULT_APPROVAL_OPS)
            if audit_logger:
                audit_logger.log_yolo_toggle(enabled=False, trigger="/approve")
            display.console.print("[yellow]YOLO 模式已关闭，恢复审批[/yellow]")
        else:
            display.console.print(
                "[bold yellow]请输入 'I UNDERSTAND THE RISKS' "
                "以确认开启 YOLO 模式:[/bold yellow]"
            )
            try:
                confirmation = (await asyncio.to_thread(input, "> ")).strip()
            except (KeyboardInterrupt, EOFError):
                display.console.print("[yellow]已取消 YOLO 模式确认[/yellow]")
                return False
            if self.ctx.approval.confirm_yolo_mode(confirmation):
                if audit_logger:
                    audit_logger.log_yolo_toggle(enabled=True, trigger="/approve")
                display.console.print(
                    "[bold red]YOLO 模式已开启，所有操作自动批准[/bold red]"
                )
            else:
                display.console.print(
                    "[yellow]确认文本不匹配，YOLO 模式未开启[/yellow]"
                )
        return False


__all__ = ["SecurityCommands"]
