"""Worktree 隔离命令：/worktree create/switch/list/delete。

通过 GitManager 管理 git worktree，实现并行隔离工作。
"""

from __future__ import annotations

from typing import TYPE_CHECKING

import structlog

if TYPE_CHECKING:
    from codepilot.commands._context import CommandContext

logger = structlog.get_logger(__name__)


class WorktreeCommands:
    """Worktree 隔离命令集合。

    支持以下子命令：
    - /worktree create <name> [--branch <branch>] [--base <ref>]
    - /worktree list
    - /worktree switch <path>
    - /worktree delete <path>
    """

    def __init__(self, ctx: CommandContext) -> None:
        self.ctx = ctx

    async def handle_worktree(self, arg: str) -> bool:
        """处理 /worktree 命令。"""
        display = self.ctx.display
        git_manager = self.ctx.git_manager

        if git_manager is None:
            display.console.print(
                "[bold red]Git 管理器未初始化[/bold red]"
            )
            return False

        if not git_manager.is_git_repo():
            display.console.print(
                "[bold red]当前目录不在 git 仓库中，无法使用 worktree[/bold red]"
            )
            return False

        parts = arg.strip().split()
        if not parts:
            self._show_help(display)
            return False

        subcommand = parts[0].lower()
        sub_args = parts[1:]

        if subcommand == "create":
            return await self._handle_create(sub_args)
        elif subcommand == "list":
            return await self._handle_list()
        elif subcommand == "switch":
            return await self._handle_switch(sub_args)
        elif subcommand == "delete":
            return await self._handle_delete(sub_args)
        else:
            display.console.print(
                f"[bold red]未知子命令: {subcommand}[/bold red]"
            )
            self._show_help(display)
            return False

    async def _handle_create(self, args: list[str]) -> bool:
        """处理 /worktree create。"""
        display = self.ctx.display
        git_manager = self.ctx.git_manager

        if not args:
            display.console.print(
                "[bold red]用法: /worktree create <name> [--branch <branch>] [--base <ref>][/bold red]"
            )
            return False

        name = args[0]
        branch = None
        base = None

        # 解析可选参数
        i = 1
        while i < len(args):
            if args[i] == "--branch" and i + 1 < len(args):
                branch = args[i + 1]
                i += 2
            elif args[i] == "--base" and i + 1 < len(args):
                base = args[i + 1]
                i += 2
            else:
                i += 1

        worktree = await git_manager.create_worktree(
            name=name, branch=branch, base=base
        )
        if worktree is None:
            display.console.print(
                f"[bold red]创建 worktree '{name}' 失败[/bold red]"
            )
            return False

        display.console.print(
            f"[green]✅ Worktree 已创建[/green]\n"
            f"  名称: {name}\n"
            f"  路径: {worktree.path}\n"
            f"  分支: {worktree.branch}\n"
            f"  HEAD: {worktree.head[:8]}"
        )
        logger.info("worktree 已创建", name=name, path=str(worktree.path))
        return False

    async def _handle_list(self) -> bool:
        """处理 /worktree list。"""
        display = self.ctx.display
        git_manager = self.ctx.git_manager

        worktrees = await git_manager.list_worktrees()
        if not worktrees:
            display.console.print("[dim]无 worktree[/dim]")
            return False

        display.console.print(f"[bold]共 {len(worktrees)} 个 worktree:[/bold]")
        for wt in worktrees:
            main_tag = " [主工作区]" if wt.is_main else ""
            display.console.print(
                f"  {'📌' if wt.is_main else '🌿'} {wt.path}\n"
                f"     分支: {wt.branch}  HEAD: {wt.head[:8]}{main_tag}"
            )
        return False

    async def _handle_switch(self, args: list[str]) -> bool:
        """处理 /worktree switch。"""
        display = self.ctx.display
        git_manager = self.ctx.git_manager

        if not args:
            display.console.print(
                "[bold red]用法: /worktree switch <path>[/bold red]"
            )
            return False

        path = args[0]
        success = git_manager.switch_worktree(path)
        if success:
            display.console.print(
                f"[green]✅ 已切换到 worktree: {path}[/green]\n"
                f"[dim]注意：当前会话的工作目录已更新，但进程工作目录未变。[/dim]"
            )
        else:
            display.console.print(
                f"[bold red]切换 worktree 失败（路径不存在: {path}）[/bold red]"
            )
        return False

    async def _handle_delete(self, args: list[str]) -> bool:
        """处理 /worktree delete。"""
        display = self.ctx.display
        git_manager = self.ctx.git_manager

        if not args:
            display.console.print(
                "[bold red]用法: /worktree delete <path>[/bold red]"
            )
            return False

        path = args[0]
        success = await git_manager.delete_worktree(path)
        if success:
            display.console.print(
                f"[green]✅ Worktree 已删除: {path}[/green]"
            )
        else:
            display.console.print(
                f"[bold red]删除 worktree 失败: {path}[/bold red]"
            )
        return False

    def _show_help(self, display: Any) -> None:
        """显示帮助信息。"""
        display.console.print(
            "[bold]Worktree 隔离命令[/bold]\n\n"
            "  [cyan]/worktree create <name>[/cyan] [--branch <branch>] [--base <ref>]\n"
            "    创建新的隔离工作区\n\n"
            "  [cyan]/worktree list[/cyan]\n"
            "    列出所有 worktree\n\n"
            "  [cyan]/worktree switch <path>[/cyan]\n"
            "    切换到指定 worktree\n\n"
            "  [cyan]/worktree delete <path>[/cyan]\n"
            "    删除指定 worktree"
        )
