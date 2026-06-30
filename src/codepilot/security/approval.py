"""审批管理器 ApprovalManager。

对 file_write/file_edit/shell_exec 等操作请求用户审批，满足
tools/registry.py 中的 ApprovalProtocol 协议。支持四种选择：
y（本次批准）、n（拒绝）、a（本会话自动批准同类）、!（YOLO 模式）。

使用 rich.panel.Panel 渲染审批面板：file 操作显示 diff 预览，
shell_exec 高亮显示完整命令。
"""

from __future__ import annotations

import asyncio
import time
from typing import Any

import structlog
from rich.console import Console
from rich.panel import Panel
from rich.syntax import Syntax
from rich.text import Text

logger = structlog.get_logger(__name__)

# 操作类型中文映射，用于面板显示
_OPERATION_LABELS: dict[str, str] = {
    "file_write": "文件写入",
    "file_edit": "文件编辑",
    "shell_exec": "Shell 执行",
    "mcp_tool": "MCP 工具调用",
}

# 内容预览最大长度
_MAX_CONTENT_PREVIEW = 2000


class ApprovalManager:
    """用户审批管理器，满足 ApprovalProtocol 协议。"""

    def __init__(
        self,
        require_approval_for: list[str] | None = None,
        auto_approve_read: bool = True,
        yolo_timeout_minutes: int = 30,
        audit_logger: Any | None = None,
    ) -> None:
        # 需要审批的操作类型集合
        self.require_approval_for: set[str] = set(require_approval_for or [])
        self.auto_approve_read: bool = bool(auto_approve_read)
        # 本会话自动批准的操作类型
        self._auto_approved: set[str] = set()
        # YOLO 模式：开启后所有操作自动批准
        self._yolo_mode: bool = False
        # YOLO 模式启用时间（monotonic 时钟），用于超时自动关闭
        self._yolo_enabled_at: float | None = None
        # YOLO 模式超时时间（分钟）
        self._yolo_timeout_minutes: int = yolo_timeout_minutes
        # rich console 实例（复用）
        self._console: Console = Console()
        # 审计日志记录器（默认使用模块级单例）
        if audit_logger is None:
            from codepilot.audit import audit_logger as _audit_logger
            self._audit_logger = _audit_logger
        else:
            self._audit_logger = audit_logger

    # ------------------------------------------------------------------
    # 公共 API
    # ------------------------------------------------------------------

    async def request_approval(self, operation: str, details: dict[str, Any]) -> bool:
        """请求用户审批操作。

        Args:
            operation: 操作类型（file_write/file_edit/shell_exec）。
            details: 操作详情（path/content/diff/command 等）。

        Returns:
            True 表示批准，False 表示拒绝。
        """
        # 1. YOLO 模式：全部放行（检查是否过期）
        if self._yolo_mode:
            if self._yolo_enabled_at is not None and (
                time.monotonic() - self._yolo_enabled_at
                > self._yolo_timeout_minutes * 60
            ):
                logger.info("YOLO 模式已超时，自动关闭")
                self.disable_yolo_mode()
            else:
                logger.debug("YOLO 模式自动批准", operation=operation)
                return True

        # 2. 不在需审批列表中：放行
        if operation not in self.require_approval_for:
            logger.debug("操作无需审批", operation=operation)
            return True

        # 3. 本会话已自动批准同类操作：放行
        if operation in self._auto_approved:
            logger.debug("会话级自动批准", operation=operation)
            return True

        # 4. 显示面板并读取用户选择
        logger.info("请求用户审批", operation=operation)
        return await self._prompt_user(operation, details)

    def enable_yolo_mode(self) -> None:
        """开启 YOLO 模式，后续所有操作自动批准。"""
        self._yolo_mode = True
        self._yolo_enabled_at = time.monotonic()
        logger.critical("YOLO 模式已开启，后续所有操作自动批准")

    def is_yolo_mode(self) -> bool:
        """返回是否处于 YOLO 模式（检查是否过期）。"""
        if not self._yolo_mode:
            return False
        if self._yolo_enabled_at is not None and (
            time.monotonic() - self._yolo_enabled_at > self._yolo_timeout_minutes * 60
        ):
            self.disable_yolo_mode()
            return False
        return True

    def confirm_yolo_mode(self, confirmation_text: str) -> bool:
        """通过确认文本开启 YOLO 模式。

        Args:
            confirmation_text: 用户输入的确认文本，必须精确匹配
                "I UNDERSTAND THE RISKS"。

        Returns:
            True 表示确认成功并已开启 YOLO 模式，False 表示确认失败。
        """
        if confirmation_text == "I UNDERSTAND THE RISKS":
            self.enable_yolo_mode()
            return True
        return False

    def disable_yolo_mode(self, default_approval_ops: list[str] | None = None) -> None:
        """关闭 YOLO 模式，恢复审批。

        Args:
            default_approval_ops: 恢复的默认需审批操作列表。为 None 时不恢复。
        """
        self._yolo_mode = False
        self._yolo_enabled_at = None
        self._auto_approved.clear()
        if default_approval_ops and not self.require_approval_for:
            self.require_approval_for = set(default_approval_ops)
        logger.info("YOLO 模式已关闭，恢复审批")

    # ------------------------------------------------------------------
    # 内部实现
    # ------------------------------------------------------------------

    async def _prompt_user(self, operation: str, details: dict[str, Any]) -> bool:
        """显示审批面板并循环读取用户输入，直到获得有效选择。

        捕获 KeyboardInterrupt/EOFError 返回 False。
        使用 asyncio.to_thread 避免同步 input() 阻塞事件循环。
        """
        # 渲染审批面板
        self._render_panel(operation, details)

        # 循环读取输入
        while True:
            try:
                choice = (
                    await asyncio.to_thread(
                        input, "批准? [Y]es / [N]o / [A]lways / [!]YOLO > "
                    )
                ).strip().lower()
            except (KeyboardInterrupt, EOFError):
                # Ctrl+C / Ctrl+D 视为拒绝
                self._console.print("[yellow]已拒绝（中断）[/yellow]")
                logger.info("用户中断审批", operation=operation)
                self._audit_logger.log_operation_rejected(
                    operation=operation, reason="interrupted"
                )
                return False

            if choice in ("y", "yes"):
                logger.info("用户批准操作", operation=operation)
                self._audit_logger.log_operation_approved(operation=operation, decision="yes")
                return True
            if choice in ("n", "no"):
                logger.info("用户拒绝操作", operation=operation)
                self._audit_logger.log_operation_rejected(operation=operation, decision="no")
                return False
            if choice == "a":
                self._auto_approved.add(operation)
                self._console.print(
                    f"[green]本会话后续 '{operation}' 操作将自动批准[/green]"
                )
                logger.info("会话级自动批准已开启", operation=operation)
                self._audit_logger.log_operation_approved(
                    operation=operation, decision="always"
                )
                return True
            if choice == "!":
                self._console.print(
                    "[bold yellow]请输入 'I UNDERSTAND THE RISKS'"
                    " 以确认开启 YOLO 模式:[/bold yellow]"
                )
                try:
                    confirmation = (
                        await asyncio.to_thread(input, "> ")
                    ).strip()
                except (KeyboardInterrupt, EOFError):
                    self._console.print("[yellow]已取消 YOLO 模式确认[/yellow]")
                    continue
                if self.confirm_yolo_mode(confirmation):
                    self._console.print(
                        "[bold red]YOLO 模式已开启，后续所有操作自动批准[/bold red]"
                    )
                    logger.critical("用户通过确认文本开启 YOLO 模式")
                    self._audit_logger.log_operation_approved(
                        operation=operation, decision="yolo"
                    )
                    return True
                self._console.print("[yellow]确认文本不匹配，YOLO 模式未开启[/yellow]")
                continue
            # 无效输入，重新提示
            self._console.print("[yellow]无效选择，请输入 y/n/a/! [/yellow]")

    def _render_panel(self, operation: str, details: dict[str, Any]) -> None:
        """渲染审批面板。

        file_write/file_edit 显示路径与 diff 预览；
        shell_exec 高亮显示完整命令。
        """
        op_label = _OPERATION_LABELS.get(operation, operation)

        # 构建面板内容
        lines: list[Text] = []
        lines.append(Text(f"操作: {op_label} ({operation})", style="bold cyan"))

        if operation in ("file_write", "file_edit"):
            # 文件操作：显示路径与 diff
            path = details.get("path", "")
            if path:
                lines.append(Text(f"路径: {path}", style="cyan"))

            diff = details.get("diff")
            if diff:
                # diff 作为嵌套面板显示
                diff_str = diff.rstrip("\n")
                # 简单着色：+ 行绿色，- 行红色，其余默认
                colored = Text()
                for line in diff_str.split("\n"):
                    if line.startswith("+"):
                        colored.append(line + "\n", style="green")
                    elif line.startswith("-"):
                        colored.append(line + "\n", style="red")
                    elif line.startswith("@@"):
                        colored.append(line + "\n", style="cyan")
                    else:
                        colored.append(line + "\n")
                diff_panel = Panel(
                    colored,
                    title="预览",
                    border_style="blue",
                    padding=(0, 1),
                )
                self._print_approval_header(lines)
                self._console.print(diff_panel)
                return
            # 无 diff 时显示 content（file_write 新文件场景）
            content = details.get("content")
            if content:
                preview = (
                    content
                    if len(content) <= _MAX_CONTENT_PREVIEW
                    else content[:_MAX_CONTENT_PREVIEW] + "\n...[truncated]"
                )
                content_panel = Panel(
                    Text(preview),
                    title="内容预览",
                    border_style="blue",
                    padding=(0, 1),
                )
                self._print_approval_header(lines)
                self._console.print(content_panel)
                return

        elif operation == "shell_exec":
            # shell_exec：高亮显示完整命令
            command = details.get("command", "")
            if command:
                lines.append(Text("命令:", style="cyan"))
                self._print_approval_header(lines)
                # 用 Syntax 高亮 shell 命令
                syntax = Syntax(command, "bash", theme="monokai", word_wrap=True)
                cmd_panel = Panel(
                    syntax,
                    title="命令",
                    border_style="red",
                    padding=(0, 1),
                )
                self._console.print(cmd_panel)
                return

        elif operation == "mcp_tool":
            # MCP 工具：显示工具名和参数
            tool_name = details.get("tool_name", "")
            if tool_name:
                lines.append(Text(f"MCP 工具: {tool_name}", style="cyan"))
            args = details.get("arguments", {})
            if args:
                import json

                args_str = json.dumps(args, ensure_ascii=False, indent=2)
                preview = (
                    args_str
                    if len(args_str) <= _MAX_CONTENT_PREVIEW
                    else args_str[:_MAX_CONTENT_PREVIEW] + "\n...[truncated]"
                )
                args_panel = Panel(
                    Text(preview),
                    title="参数",
                    border_style="blue",
                    padding=(0, 1),
                )
                self._print_approval_header(lines)
                self._console.print(args_panel)
                return

        # 兜底：仅显示操作信息
        self._print_approval_header(lines)

    def _print_approval_header(self, lines: list[Text]) -> None:
        """打印审批请求头面板（操作信息）。"""
        self._console.print(
            Panel(
                self._compose_content(lines),
                title="审批请求",
                border_style="yellow",
                padding=(0, 1),
            )
        )

    @staticmethod
    def _compose_content(lines: list[Text]) -> Text:
        """将多行 Text 合并为单个 Text（用换行连接）。"""
        content = Text()
        for i, line in enumerate(lines):
            content.append(line)
            if i < len(lines) - 1:
                content.append("\n")
        return content


__all__ = ["ApprovalManager"]
