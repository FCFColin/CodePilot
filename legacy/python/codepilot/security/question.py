"""用户提问管理器 QuestionManager。

基于 Rich 面板渲染提问 UI，支持多选项选择和自由文本输入。
满足 codepilot_tools._impl.question.QuestionHandler 协议。

参考：ApprovalManager 的 UI 渲染模式和 asyncio.to_thread 输入读取。
"""

from __future__ import annotations

import asyncio
from typing import Any

import structlog
from rich.console import Console
from rich.panel import Panel
from rich.text import Text

logger = structlog.get_logger(__name__)

# 问题文本最大长度
_MAX_QUESTION_LENGTH = 2000


class QuestionManager:
    """用户提问管理器，满足 QuestionHandler 协议。

    使用 Rich 渲染提问面板，支持多选项编号选择和自由文本输入。
    所有输入通过 asyncio.to_thread 读取，避免阻塞事件循环。
    """

    def __init__(self, console: Console | None = None) -> None:
        self._console: Console = console or Console()

    async def ask(
        self,
        question: str,
        options: list[str] | None = None,
        allow_free_text: bool = True,
    ) -> str:
        """向用户提问并等待回答。

        Args:
            question: 问题文本。
            options: 可选的选项列表。
            allow_free_text: 是否允许自由文本输入。

        Returns:
            用户的回答。
        """
        # 渲染提问面板
        self._render_question(question, options, allow_free_text)

        # 循环读取输入直到获得有效回答
        while True:
            try:
                if options:
                    hint = "输入编号"
                    if allow_free_text:
                        hint += "或自定义回答"
                    raw = await asyncio.to_thread(input, f"\n{hint} > ")
                else:
                    raw = await asyncio.to_thread(input, "\n> ")
                raw = raw.strip()
            except (KeyboardInterrupt, EOFError):
                logger.info("用户中断提问")
                raise

            # 有选项时尝试匹配编号
            if options and raw:
                if raw.isdigit():
                    idx = int(raw) - 1
                    if 0 <= idx < len(options):
                        logger.info(
                            "用户选择了选项",
                            index=idx,
                            option=options[idx][:50],
                        )
                        return options[idx]
                # 非数字输入
                if allow_free_text:
                    return raw
                if not allow_free_text:
                    self._console.print(
                        "[yellow]请输入选项编号，不支持自由文本输入[/yellow]"
                    )
                    continue

            # 无选项模式
            if not options:
                if raw or not allow_free_text:
                    return raw
                self._console.print("[yellow]请输入回答[/yellow]")
                continue

            # 有选项但输入为空
            if not raw and options:
                self._console.print("[yellow]请输入选项编号或自定义回答[/yellow]")
                continue

    def _render_question(
        self,
        question: str,
        options: list[str] | None,
        allow_free_text: bool,
    ) -> None:
        """渲染提问面板。"""
        # 截断过长的问题
        display_question = question[:_MAX_QUESTION_LENGTH]
        if len(question) > _MAX_QUESTION_LENGTH:
            display_question += "...[truncated]"

        content = Text()
        content.append("❓ Agent 提问\n", style="bold yellow")
        content.append("\n")
        content.append(display_question, style="white")

        if options:
            content.append("\n\n选项：", style="cyan")
            for i, opt in enumerate(options, 1):
                content.append(f"\n  {i}. {opt}", style="green")

        if allow_free_text:
            content.append(
                "\n\n（可直接输入选项编号或自定义回答）", style="dim"
            )
        elif options:
            content.append(
                "\n\n（请输入选项编号）", style="dim"
            )

        self._console.print(
            Panel(
                content,
                title="[bold yellow]Agent 提问[/bold yellow]",
                border_style="yellow",
                padding=(0, 1),
            )
        )


__all__ = ["QuestionManager"]
