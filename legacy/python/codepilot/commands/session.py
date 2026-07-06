"""会话管理命令：/sessions, /export, /rollback, /compact。"""

from __future__ import annotations

import os
from dataclasses import asdict
from pathlib import Path
from typing import TYPE_CHECKING, Any, cast

import structlog

from codepilot_foundation.exceptions import CodePilotError

if TYPE_CHECKING:
    from codepilot.commands._context import CommandContext

logger = structlog.get_logger(__name__)


class SessionCommands:
    """会话管理命令集合。"""

    def __init__(self, ctx: CommandContext) -> None:
        self.ctx = ctx

    async def handle_sessions(self, arg: str) -> bool:
        """处理 /sessions 命令。"""
        sessions = await self.ctx.session_storage.list_sessions(limit=10)
        self.ctx.display.show_sessions(cast(list[dict[str, Any]], sessions))
        return False

    async def handle_export_command(self, arg: str) -> bool:
        """处理 /export 命令，导出当前会话到文件。"""
        display = self.ctx.display
        fmt = arg.strip().lower() if arg.strip() else "markdown"
        if fmt not in ("markdown", "json"):
            display.console.print(
                f"[bold red]不支持的格式: {fmt}（可选: markdown / json）[/bold red]"
            )
            return False

        try:
            record = self.ctx.session_manager.get_record()
        except Exception as e:
            display.console.print(f"[bold red]获取会话记录失败: {e}[/bold red]")
            return False

        ext = "md" if fmt == "markdown" else "json"
        session_id = record.get("session_id", "unknown")
        file_name = f"codepilot-session-{session_id}.{ext}"
        export_dir = Path(os.path.expanduser("~")) / ".codepilot" / "exports"
        export_dir.mkdir(parents=True, exist_ok=True)
        file_path = export_dir / file_name

        try:
            if fmt == "markdown":
                content = self.ctx.session_exporter.to_markdown(record)
            else:
                content = self.ctx.session_exporter.to_json(record)
            file_path.write_text(content, encoding="utf-8")
            display.console.print(f"[green]已导出会话到: {file_path}[/green]")
        except OSError as e:
            display.console.print(f"[bold red]导出失败: {e}[/bold red]")
        return False

    async def handle_rollback_command(self, arg: str) -> bool:
        """处理 /rollback 命令，回退到指定轮次。"""
        display = self.ctx.display
        if not arg:
            display.console.print("[yellow]用法: /rollback <轮次号>[/yellow]")
            display.console.print("回退到指定轮次，删除该轮次之后的所有对话和文件变更")
            return False

        try:
            target_turn = int(arg)
        except ValueError:
            display.console.print(f"[red]无效轮次号: {arg}[/red]")
            return False

        messages = self.ctx.context_manager.messages
        total_turns = len([m for m in messages if m.role == "user"])

        if target_turn < 1 or target_turn > total_turns:
            display.console.print(f"[red]轮次号超出范围 (1-{total_turns})[/red]")
            return False

        undone, failed = self.ctx.undo_tracker.undo_to_turn(target_turn)
        file_msg = ""
        if undone > 0:
            file_msg = f"，撤销了 {undone} 个文件变更"
            if failed > 0:
                file_msg += f"（{failed} 个失败）"

        keep_count = target_turn * 2
        if len(messages) > keep_count:
            removed = messages[keep_count:]
            self.ctx.context_manager.messages = messages[:keep_count]
            display.console.print(
                f"[green]已回退到第 {target_turn} 轮，"
                f"删除了 {len(removed)} 条消息{file_msg}[/green]"
            )
        else:
            display.console.print(
                f"[yellow]当前只有 {total_turns} 轮对话，无需回退[/yellow]"
            )
        return False

    async def handle_compact(self, arg: str) -> bool:
        """处理 /compact 命令。"""
        self.ctx.display.console.print("[dim]正在压缩上下文...[/dim]")
        pre_stats = self.ctx.context_manager.get_stats()
        try:
            comp_stats = await self.ctx.context_manager.force_compress()
            if comp_stats is None:
                self.ctx.display.console.print(
                    "[yellow]无需压缩（上下文已为空）[/yellow]"
                )
                return False
            logger.info(
                "上下文压缩",
                trigger="manual",
                pre_tokens=pre_stats["total_tokens"],
                post_tokens=self.ctx.context_manager.total_tokens,
                messages_compressed=comp_stats.messages_compressed,
            )
            self.ctx.display.on_compression(asdict(comp_stats))
        except CodePilotError as e:
            await self.ctx.display.on_error(f"压缩失败: {e}")
        return False


__all__ = ["SessionCommands"]
