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

from codepilot_foundation.protocols._audit import AuditLoggerProtocol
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
        audit_logger: AuditLoggerProtocol | None = None,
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
            from codepilot_security._path_validator import _NULL_AUDIT
            self._audit_logger = _NULL_AUDIT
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
        # 1. YOLO 模式：全部放行（is_yolo_mode 自动处理超时关闭）
        if self.is_yolo_mode():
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
        self._render_panel(operation, details)

        while True:
            try:
                choice = (
                    (
                        await asyncio.to_thread(
                            input, "批准? [Y]es / [N]o / [A]lways / [!]YOLO > "
                        )
                    )
                    .strip()
                    .lower()
                )
            except (KeyboardInterrupt, EOFError):
                self._console.print("[yellow]已拒绝（中断）[/yellow]")
                logger.info("用户中断审批", operation=operation)
                self._audit_logger.log_operation_rejected(
                    operation=operation, reason="interrupted"
                )
                return False

            handlers = {
                "y": self._handle_yes_choice,
                "yes": self._handle_yes_choice,
                "n": self._handle_no_choice,
                "no": self._handle_no_choice,
                "a": self._handle_always_choice,
                "!": self._handle_yolo_choice,
            }
            handler = handlers.get(choice)
            if handler:
                result = await handler(operation)
                if result is None:
                    continue
                return result
            self._console.print("[yellow]无效选择，请输入 y/n/a/! [/yellow]")

    async def _handle_yes_choice(self, operation: str) -> bool:
        logger.info("用户批准操作", operation=operation)
        self._audit_logger.log_operation_approved(operation=operation, decision="yes")
        return True

    async def _handle_no_choice(self, operation: str) -> bool:
        logger.info("用户拒绝操作", operation=operation)
        self._audit_logger.log_operation_rejected(operation=operation, decision="no")
        return False

    async def _handle_always_choice(self, operation: str) -> bool:
        self._auto_approved.add(operation)
        self._console.print(
            f"[green]本会话后续 '{operation}' 操作将自动批准[/green]"
        )
        logger.info("会话级自动批准已开启", operation=operation)
        self._audit_logger.log_operation_approved(operation=operation, decision="always")
        return True

    async def _handle_yolo_choice(self, operation: str) -> bool | None:
        self._console.print(
            "[bold yellow]请输入 'I UNDERSTAND THE RISKS'"
            " 以确认开启 YOLO 模式:[/bold yellow]"
        )
        try:
            confirmation = (await asyncio.to_thread(input, "> ")).strip()
        except (KeyboardInterrupt, EOFError):
            self._console.print("[yellow]已取消 YOLO 模式确认[/yellow]")
            return None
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
        return None

    def _render_panel(self, operation: str, details: dict[str, Any]) -> None:
        """渲染审批面板。"""
        op_label = _OPERATION_LABELS.get(operation, operation)
        lines: list[Text] = [Text(f"操作: {op_label} ({operation})", style="bold cyan")]

        is_file_op = operation in ("file_write", "file_edit")
        if is_file_op and self._render_file_panel(details, lines):
            return
        if operation == "shell_exec" and self._render_shell_panel(details, lines):
            return
        if operation == "mcp_tool" and self._render_mcp_panel(details, lines):
            return

        self._print_approval_header(lines)

    @staticmethod
    def _preview_text(text: str) -> str:
        if len(text) <= _MAX_CONTENT_PREVIEW:
            return text
        return text[:_MAX_CONTENT_PREVIEW] + "\n...[truncated]"

    def _render_file_panel(self, details: dict[str, Any], lines: list[Text]) -> bool:
        """渲染文件操作面板。返回 True 表示已处理。"""
        path = details.get("path", "")
        if path:
            lines.append(Text(f"路径: {path}", style="cyan"))

        diff = details.get("diff")
        if diff:
            diff_str = diff.rstrip("\n")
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
            self._print_approval_header(lines)
            self._console.print(Panel(colored, title="预览", border_style="blue"))
            return True

        content = details.get("content")
        if content:
            self._print_approval_header(lines)
            self._console.print(
                Panel(
                    Text(self._preview_text(content)),
                    title="内容预览",
                    border_style="blue",
                ),
            )
            return True
        return False

    def _render_shell_panel(self, details: dict[str, Any], lines: list[Text]) -> bool:
        """渲染 shell 执行面板。返回 True 表示已处理。"""
        command = details.get("command", "")
        if not command:
            return False
        lines.append(Text("命令:", style="cyan"))
        self._print_approval_header(lines)
        syntax = Syntax(command, "bash", theme="monokai", word_wrap=True)
        self._console.print(
            Panel(syntax, title="命令", border_style="red", padding=(0, 1)),
        )
        return True

    def _render_mcp_panel(self, details: dict[str, Any], lines: list[Text]) -> bool:
        """渲染 MCP 工具面板。返回 True 表示已处理。"""
        import json

        tool_name = details.get("tool_name", "")
        if tool_name:
            lines.append(Text(f"MCP 工具: {tool_name}", style="cyan"))
        args = details.get("arguments", {})
        if not args:
            return False
        args_str = json.dumps(args, ensure_ascii=False, indent=2)
        preview = self._preview_text(args_str)
        self._print_approval_header(lines)
        self._console.print(
            Panel(Text(preview), title="参数", border_style="blue", padding=(0, 1)),
        )
        return True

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
