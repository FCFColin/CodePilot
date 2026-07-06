"""Live assistant panel management.

Encapsulates rich.live.Live display for assistant streaming responses.
"""

from __future__ import annotations

import contextlib

from rich.console import Console
from rich.live import Live
from rich.panel import Panel
from rich.text import Text


class AssistantLivePanel:
    """Manages a rich.live.Live display for assistant streaming responses."""

    def __init__(self, console: Console, show_thinking: bool = True) -> None:
        self._console = console
        self._show_thinking = show_thinking
        self._live: Live | None = None
        self._current_text: str = ""
        self._current_thinking: str = ""
        self._thinking_finalized: bool = False

    def start(self) -> None:
        """启动 Live 实时显示 assistant 回复面板。"""
        if self._live is not None:
            return
        self._current_text = ""
        self._current_thinking = ""
        self._thinking_finalized = False
        self._live = Live(
            self._build_assistant_panel(),
            console=self._console,
            refresh_per_second=15,
            transient=False,
        )
        self._live.start()

    def update_text(self, text: str) -> None:
        """累积文本 delta 并更新 Live 显示。"""
        if not self._thinking_finalized and self._current_thinking:
            self._thinking_finalized = True
        self._current_text += text
        if self._live is not None:
            with contextlib.suppress(Exception):
                self._live.update(self._build_assistant_panel())

    def update_thinking(self, text: str) -> None:
        """累积思考 delta 并更新 Live 显示。"""
        if not self._show_thinking:
            return
        self._current_thinking += text
        if self._live is not None:
            with contextlib.suppress(Exception):
                self._live.update(self._build_assistant_panel())

    def stop(self) -> Panel | None:
        """停止 Live，返回最终面板（如有）。

        Live 运行时：停止并返回最终面板。
        Live 未运行但有累积文本：返回面板（用于非 TTY 打印）。
        无内容：返回 None。
        """
        result: Panel | None = None
        if self._live is not None:
            try:
                panel = self._build_assistant_panel()
                self._live.update(panel)
                self._live.stop()
                result = panel
            except Exception:
                with contextlib.suppress(Exception):
                    self._live.stop()
            self._live = None
        elif self._current_text:
            result = self._build_assistant_panel()
        self._current_text = ""
        self._current_thinking = ""
        self._thinking_finalized = False
        return result

    def _build_assistant_panel(self) -> Panel:
        """构建 assistant 回复面板。"""
        parts: list[Text | str] = []

        if self._current_thinking and self._show_thinking:
            thinking_text = Text(self._current_thinking, style="dim italic")
            parts.append(thinking_text)
            if self._current_text:
                parts.append(Text("\n─" * 40 + "\n", style="dim"))

        if self._current_text:
            parts.append(Text(self._current_text))

        if not parts:
            parts.append(Text("...", style="dim italic"))

        content = Text.assemble(*parts)
        return Panel(
            content,
            title="Assistant",
            border_style="green",
            padding=(0, 1),
        )
