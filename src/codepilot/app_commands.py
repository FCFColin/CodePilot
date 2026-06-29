"""Slash 命令处理器。

从 App 中拆出的 REPL slash 命令路由与各命令 handler，通过 SlashCommandHandler
持有 App 引用访问组合根上的组件。
"""

from __future__ import annotations

import asyncio
import logging
import os
from dataclasses import asdict
from pathlib import Path
from typing import TYPE_CHECKING, Any, cast

import structlog
from rich.table import Table

from codepilot.audit import audit_logger
from codepilot.exceptions import CodePilotError
from codepilot.logging_config import setup_logging
from codepilot.tools.plan_tool import PlanTool
from codepilot.tools.registry import DEFAULT_APPROVAL_OPS

if TYPE_CHECKING:
    from codepilot.app import App

logger = structlog.get_logger(__name__)

_DEFAULT_APPROVAL_OPS: list[str] = list(DEFAULT_APPROVAL_OPS)


class SlashCommandHandler:
    """REPL slash 命令路由与 handler 集合。"""

    def __init__(self, app: App) -> None:
        self.app = app

    # 命令路由表：cmd → handler 方法名
    SLASH_COMMAND_MAP: dict[str, str] = {
        "/quit": "handle_quit",
        "/exit": "handle_quit",
        "/help": "handle_help",
        "/config": "handle_config",
        "/stats": "handle_stats",
        "/clear": "handle_clear",
        "/compact": "handle_compact",
        "/history": "handle_history",
        "/model": "handle_model_command",
        "/provider": "handle_provider_command",
        "/approve": "handle_approve_command",
        "/rollback": "handle_rollback_command",
        "/plan": "handle_plan_command",
        "/providers": "handle_providers_command",
        "/undo": "handle_undo",
        "/sessions": "handle_sessions",
        "/cost": "handle_cost",
        "/export": "handle_export_command",
        "/debug": "handle_debug_command",
        "/mcp": "handle_mcp_command",
        "/memory": "handle_memory_command",
    }

    async def handle(self, command: str) -> bool:
        """处理 slash 命令（路由分发器）。

        Args:
            command: 用户输入的 slash 命令（含 /）。

        Returns:
            True 表示应退出 REPL，False 表示继续。
        """
        parts = command.strip().split(None, 1)
        cmd = parts[0].lower() if parts else ""
        arg = parts[1].strip() if len(parts) > 1 else ""

        handler_name = self.SLASH_COMMAND_MAP.get(cmd)
        if handler_name is not None:
            handler = getattr(self, handler_name)
            return cast(bool, await handler(arg))

        # 未知命令
        await self.app.display.on_error(f"未知命令: {cmd}（输入 /help 查看可用命令）")
        return False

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

    async def handle_compact(self, arg: str) -> bool:
        """处理 /compact 命令。"""
        self.app.display.console.print("[dim]正在压缩上下文...[/dim]")
        # 结构化日志：压缩前 token 数
        pre_stats = self.app.context_manager.get_stats()
        try:
            comp_stats = await self.app.context_manager.force_compress()
            # 结构化日志：压缩结果
            logger.info(
                "上下文压缩",
                trigger="manual",
                pre_tokens=pre_stats["total_tokens"],
                post_tokens=self.app.context_manager.total_tokens,
                messages_compressed=comp_stats.messages_compressed,
            )
            self.app.display.on_compression(asdict(comp_stats))
        except CodePilotError as e:
            await self.app.display.on_error(f"压缩失败: {e}")
        return False

    async def handle_history(self, arg: str) -> bool:
        """处理 /history 命令。"""
        self.app.display.show_history(self.app.context_manager.messages)
        return False

    async def handle_undo(self, arg: str) -> bool:
        """处理 /undo 命令。"""
        # 优先尝试 Git 撤销最近一次 codepilot 提交
        if self.app.git_manager.is_git_repo():
            git_success, git_message = await self.app.git_manager.undo_last_commit()
            if git_success:
                self.app.display.console.print(
                    f"[green]已撤销 Git 提交: {git_message}[/green]"
                )
                return False
            # Git 撤销失败（非 codepilot 提交或无提交），回退到内存撤销
        # 回退到内存 UndoTracker.undo()
        success, message = self.app.undo_tracker.undo()
        if success:
            self.app.display.console.print(f"[green]{message}[/green]")
        else:
            self.app.display.console.print(f"[yellow]{message}[/yellow]")
        return False

    async def handle_sessions(self, arg: str) -> bool:
        """处理 /sessions 命令。"""
        sessions = await self.app.session_storage.list_sessions(limit=10)
        self.app.display.show_sessions(cast(list[dict[str, Any]], sessions))
        return False

    async def handle_cost(self, arg: str) -> bool:
        """处理 /cost 命令。"""
        report = self.app._cost_tracker.format_report()
        self.app.display.console.print(f"[cyan]{report}[/cyan]")
        return False

    async def handle_model_command(self, arg: str) -> bool:
        """处理 /model 命令。"""
        display = self.app.display
        if not arg:
            # 显示当前模型
            current = self.app.config.providers[self.app.config.provider].model
            display.console.print(f"[cyan]当前模型: {current}[/cyan]")
            display.console.print("[dim]用法: /model <model_name>[/dim]")
            return False
        # 切换模型
        new_prov = self.app.config.providers[self.app.config.provider].model_copy(
            update={"model": arg}
        )
        new_providers = dict(self.app.config.providers)
        new_providers[self.app.config.provider] = new_prov
        self.app.config.providers = new_providers
        # 重新创建 provider 和 agent_loop
        self.app._recreate_provider_and_loop()
        display.console.print(f"[green]已切换模型到: {arg}[/green]")
        return False

    async def handle_provider_command(self, arg: str) -> bool:
        """处理 /provider 命令。"""
        display = self.app.display
        if not arg:
            prov = self.app.config.provider
            display.console.print(f"[cyan]当前 provider: {prov}[/cyan]")
            available = ", ".join(self.app.config.providers.keys())
            display.console.print(f"[dim]可用: {available}[/dim]")
            return False
        # 验证 provider 名称
        if arg not in self.app.config.providers:
            available = ", ".join(self.app.config.providers.keys())
            display.console.print(
                f"[bold red]不支持的 provider: {arg}（可用: {available}）[/bold red]"
            )
            return False
        self.app.config.provider = arg
        self.app._recreate_provider_and_loop()
        # 更新 DisplayManager 的 provider_name
        self.app.display.provider_name = arg
        display.console.print(f"[green]已切换 provider 到: {arg}[/green]")
        return False

    async def handle_approve_command(self, arg: str) -> bool:
        """处理 /approve 命令，切换 YOLO 模式。"""
        display = self.app.display
        if self.app.approval.is_yolo_mode():
            self.app.approval.disable_yolo_mode(_DEFAULT_APPROVAL_OPS)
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
            if self.app.approval.confirm_yolo_mode(confirmation):
                audit_logger.log_yolo_toggle(enabled=True, trigger="/approve")
                display.console.print(
                    "[bold red]YOLO 模式已开启，所有操作自动批准[/bold red]"
                )
            else:
                display.console.print(
                    "[yellow]确认文本不匹配，YOLO 模式未开启[/yellow]"
                )
        return False

    async def handle_rollback_command(self, arg: str) -> bool:
        """处理 /rollback 命令，回退到指定轮次。

        删除目标轮次之后的所有对话消息，并撤销对应的文件变更。

        Args:
            arg: 目标轮次号。

        Returns:
            False 表示继续 REPL。
        """
        display = self.app.display
        if not arg:
            display.console.print("[yellow]用法: /rollback <轮次号>[/yellow]")
            display.console.print("回退到指定轮次，删除该轮次之后的所有对话和文件变更")
            return False

        try:
            target_turn = int(arg)
        except ValueError:
            display.console.print(f"[red]无效轮次号: {arg}[/red]")
            return False

        # 获取对话历史
        messages = self.app.context_manager.messages
        total_turns = len([m for m in messages if m.role == "user"])

        if target_turn < 1 or target_turn > total_turns:
            display.console.print(f"[red]轮次号超出范围 (1-{total_turns})[/red]")
            return False

        # 1. 撤销文件变更
        undone, failed = self.app.undo_tracker.undo_to_turn(target_turn)
        file_msg = ""
        if undone > 0:
            file_msg = f"，撤销了 {undone} 个文件变更"
            if failed > 0:
                file_msg += f"（{failed} 个失败）"

        # 2. 保留前 target_turn*2 条消息（user+assistant 对）
        keep_count = target_turn * 2
        if len(messages) > keep_count:
            removed = messages[keep_count:]
            self.app.context_manager.messages = messages[:keep_count]
            display.console.print(
                f"[green]已回退到第 {target_turn} 轮，"
                f"删除了 {len(removed)} 条消息{file_msg}[/green]"
            )
        else:
            display.console.print(
                f"[yellow]当前只有 {total_turns} 轮对话，无需回退[/yellow]"
            )
        return False

    async def handle_plan_command(self, arg: str) -> bool:
        """处理 /plan 命令，显示当前执行计划。

        Returns:
            False 表示继续 REPL。
        """
        plan = PlanTool.get_current_plan()
        if plan is None:
            self.app.display.console.print("[yellow]当前没有活跃的执行计划[/yellow]")
        else:
            tool = PlanTool()
            status = tool._get_status()
            self.app.display.console.print(status)
        return False

    async def handle_providers_command(self, arg: str) -> bool:
        """处理 /providers 命令，显示所有已配置的 provider。

        Returns:
            False 表示继续 REPL。
        """
        table = Table(title="已配置的 Providers")
        table.add_column("名称", style="cyan")
        table.add_column("类型", style="green")
        table.add_column("Base URL", style="blue")
        table.add_column("模型", style="magenta")
        table.add_column("状态", style="yellow")

        current_provider = self.app.config.provider

        for name, pcfg in self.app.config.providers.items():
            is_active = "→ 当前" if name == current_provider else ""
            table.add_row(
                name,
                pcfg.type,
                pcfg.base_url or "(默认)",
                pcfg.model or "(默认)",
                is_active,
            )

        self.app.display.console.print(table)
        return False

    async def handle_export_command(self, arg: str) -> bool:
        """处理 /export 命令，导出当前会话到文件。

        Args:
            arg: 导出格式（markdown 或 json），默认 markdown。
        """
        display = self.app.display
        fmt = arg.strip().lower() if arg.strip() else "markdown"
        if fmt not in ("markdown", "json"):
            display.console.print(
                f"[bold red]不支持的格式: {fmt}（可选: markdown / json）[/bold red]"
            )
            return False

        try:
            record = self.app.session_manager.get_record()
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
                content = self.app.session_exporter.to_markdown(record)
            else:
                content = self.app.session_exporter.to_json(record)
            file_path.write_text(content, encoding="utf-8")
            display.console.print(f"[green]已导出会话到: {file_path}[/green]")
        except OSError as e:
            display.console.print(f"[bold red]导出失败: {e}[/bold red]")
        return False

    async def handle_debug_command(self, arg: str) -> bool:
        """处理 /debug 命令，控制调试模式。

        Args:
            arg: 子命令（on/off/context/tools），为空时显示当前状态。

        Returns:
            False 表示继续 REPL。
        """
        display = self.app.display
        subcmd = arg.strip().lower()

        if subcmd == "on":
            setup_logging(verbose=True)
            display.console.print("[green]Debug mode enabled[/green]")
        elif subcmd == "off":
            setup_logging(verbose=False)
            display.console.print("[green]Debug mode disabled[/green]")
        elif subcmd == "context":
            # 显示当前上下文消息数和 token 数
            stats = self.app.context_manager.get_stats()
            display.console.print(
                f"[cyan]Debug Context[/cyan]\n"
                f"  消息数: {stats['message_count']}\n"
                f"  Token 数: {stats['total_tokens']}/{stats['max_tokens']}\n"
                f"  利用率: {stats['utilization']:.1%}\n"
                f"  压缩次数: {stats['compression_count']}"
            )
        elif subcmd == "tools":
            # 显示工具注册表状态
            tools = self.app.tool_registry.list_tools()
            tool_lines = "\n".join(f"  - {t.name}" for t in tools)
            display.console.print(f"[cyan]Debug Tools[/cyan]\n{tool_lines}")
        else:
            status = "on" if logging.getLogger().level <= logging.DEBUG else "off"
            display.console.print(f"[cyan]Debug mode: {status}[/cyan]")
            display.console.print("[dim]用法: /debug [on|off|context|tools][/dim]")
        return False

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

    async def handle_memory_command(self, arg: str) -> bool:
        """处理 /memory 命令，管理跨会话记忆。"""
        display = self.app.display
        if self.app.memory_manager is None:
            display.console.print("[yellow]记忆系统未初始化[/yellow]")
            return False
        subcmd = arg.strip().lower()
        if subcmd.startswith("add "):
            text = arg.strip()[4:].strip()
            if text:
                self.app.memory_manager.save_project_memory(text)
                display.console.print(f"[green]已保存记忆: {text[:50]}[/green]")
            else:
                display.console.print("[yellow]请输入记忆内容[/yellow]")
        elif subcmd == "clear":
            self.app.memory_manager.clear_all_memories()
            display.console.print("[green]所有记忆已清除[/green]")
        else:
            memories = self.app.memory_manager.list_memories()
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


__all__ = ["SlashCommandHandler"]
