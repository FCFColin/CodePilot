"""UI 显示管理器。

实现 DisplayManager 类，提供 AgentLoop 需要的所有 UICallback 回调方法，
使用 rich 库渲染用户输入面板、工具调用面板、assistant 流式回复、
token 用量状态栏、安全拒绝面板、压缩通知等。

面板渲染逻辑委托给 _panels 模块，slash 命令显示委托给 _slash 模块。

注意：ui/ 是 src/ 中唯一允许通过 rich Console 输出的子包。
"""

from __future__ import annotations

import contextlib
from typing import Any

from rich.console import Console
from rich.live import Live
from rich.panel import Panel
from rich.text import Text

from codepilot.config import Config, UIConfig
from codepilot.context.manager import ContextStats
from codepilot.cost.tracker import estimate_cost
from codepilot.providers.base import Message
from codepilot.ui import _panels, _slash


class DisplayManager:
    """UI 显示管理器，实现 agent.loop.UICallback Protocol。

    使用 rich 库渲染所有 UI 元素：
    - assistant 流式回复（Live 实时更新，最终面板包裹）
    - 工具调用与结果面板
    - token 用量底部状态栏
    - 安全拒绝、压缩通知、错误等面板

    面板渲染委托给 _panels，slash 命令显示委托给 _slash。
    """

    def __init__(
        self,
        config: UIConfig,
        provider_name: str = "",
        model_name: str = "",
        context_manager: Any = None,
    ) -> None:
        self.config = config
        self.provider_name = provider_name
        self.model_name = model_name
        self.context_manager = context_manager
        self.console = Console()

        # 流式文本累积状态
        self._live: Live | None = None
        self._current_text: str = ""
        self._current_thinking: str = ""
        self._thinking_finalized: bool = False

        # 累计 input/output token 用量（来自 on_usage 事件）
        self._cumulative_input: int = 0
        self._cumulative_output: int = 0

    @property
    def _is_tty(self) -> bool:
        """当前 console 是否为 TTY（测试可替换 console 后自动生效）。"""
        return self.console.is_terminal

    # ------------------------------------------------------------------
    # 流式文本管理
    # ------------------------------------------------------------------

    def _start_live(self) -> None:
        """启动 Live 实时显示 assistant 回复面板。"""
        if self._live is not None:
            return
        self._current_text = ""
        self._current_thinking = ""
        self._thinking_finalized = False
        self._live = Live(
            self._build_assistant_panel(),
            console=self.console,
            refresh_per_second=15,
            transient=False,
        )
        self._live.start()

    def _stop_live(self) -> None:
        """停止 Live，将最终面板输出到控制台。"""
        if self._live is not None:
            try:
                self._live.update(self._build_assistant_panel())
                self._live.stop()
            except Exception:
                with contextlib.suppress(Exception):
                    self._live.stop()
            self._live = None
        elif self._current_text and not self._is_tty:
            self.console.print(self._build_assistant_panel())
        self._current_text = ""
        self._current_thinking = ""
        self._thinking_finalized = False

    def _build_assistant_panel(self) -> Panel:
        """构建 assistant 回复面板。"""
        parts: list[Text | str] = []

        if self._current_thinking and self.config.show_thinking:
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

    # ------------------------------------------------------------------
    # UICallback Protocol 方法（async，由 AgentLoop 调用）
    # ------------------------------------------------------------------

    async def on_text_delta(self, text: str) -> None:
        """流式输出文本。用 rich.live.Live 实时更新 assistant 面板。"""
        if not self._thinking_finalized and self._current_thinking:
            self._thinking_finalized = True
        self._current_text += text
        if self._is_tty:
            if self._live is None:
                self._start_live()
            if self._live is not None:
                with contextlib.suppress(Exception):
                    self._live.update(self._build_assistant_panel())

    async def on_thinking_delta(self, text: str) -> None:
        """显示思考过程（灰色/暗色，斜体），累积到 Live 面板中。"""
        if not self.config.show_thinking:
            return
        self._current_thinking += text
        if self._is_tty:
            if self._live is None:
                self._start_live()
            if self._live is not None:
                with contextlib.suppress(Exception):
                    self._live.update(self._build_assistant_panel())

    async def on_tool_call(self, name: str, arguments: dict[str, Any]) -> None:
        """显示工具调用面板。"""
        self._stop_live()
        if not self.config.show_tool_calls:
            return
        self.console.print(_panels.build_tool_call_panel(name, arguments))

    async def on_tool_result(self, name: str, result: str, success: bool) -> None:
        """显示工具结果面板。"""
        self._stop_live()
        if not self.config.show_tool_calls:
            return
        self.console.print(
            _panels.build_tool_result_panel(
                name, result, success, self.config.max_diff_lines
            )
        )

    async def on_usage(self, input_tokens: int, output_tokens: int) -> None:
        """显示 token 用量底部状态栏。"""
        self._cumulative_input += input_tokens
        self._cumulative_output += output_tokens

        if not self.config.show_token_usage:
            return
        if not self._is_tty:
            return

        self._stop_live()
        self._print_usage_panel()

    def _print_usage_panel(self) -> None:
        """打印 token 用量面板。"""
        cumulative_total = self._cumulative_input + self._cumulative_output

        context_tokens = cumulative_total
        max_tokens = 0
        usage_percent = 0.0
        if self.context_manager is not None:
            try:
                stats = self.context_manager.get_stats()
                context_tokens = stats.get("total_tokens", cumulative_total)
                max_tokens = stats.get("max_tokens", 0)
                utilization = stats.get("utilization", 0.0)
                usage_percent = utilization * 100
            except (KeyError, TypeError, ValueError):
                pass

        cost = 0.0
        if self.config.show_cost_estimate:
            cost = estimate_cost(
                self.model_name,
                self._cumulative_input,
                self._cumulative_output,
            )

        content = Text()
        content.append(
            f"   Input: {self._cumulative_input:,} | "
            f"Output: {self._cumulative_output:,} | "
            f"Total: {cumulative_total:,}\n",
            style="bold",
        )
        if max_tokens > 0:
            content.append(
                f"   Context: {context_tokens:,} / {max_tokens:,} "
                f"({usage_percent:.1f}%)",
                style="cyan",
            )
        else:
            content.append(
                f"   Context: {context_tokens:,}",
                style="cyan",
            )
        if self.config.show_cost_estimate:
            content.append(
                f" | Est. Cost: ${cost:.4f}",
                style="green",
            )

        self.console.print(
            Panel(
                content,
                title="Token Usage",
                border_style="dim",
                padding=(0, 1),
            )
        )

    async def on_error(self, error: str) -> None:
        """显示错误信息（红色）。"""
        self._stop_live()
        self.console.print(_panels.build_error_panel(error))

    async def on_turn_end(self) -> None:
        """单次 run 调用结束。停止 Live 流式显示。"""
        self._stop_live()
        if (
            not self._is_tty
            and self.config.show_token_usage
            and self._cumulative_input + self._cumulative_output > 0
        ):
            self._print_usage_panel()

    # ------------------------------------------------------------------
    # 其他事件显示方法
    # ------------------------------------------------------------------

    def on_user_input(self, text: str) -> None:
        """显示用户输入面板。"""
        self._stop_live()
        self.console.print(_panels.build_user_input_panel(text))

    def on_security_block(self, operation: str, reason: str) -> None:
        """显示安全拒绝面板。"""
        self._stop_live()
        self.console.print(_panels.build_security_block_panel(operation, reason))

    def on_compression(self, stats: dict[str, Any]) -> None:
        """显示上下文压缩通知面板。"""
        self._stop_live()
        self.console.print(_panels.build_compression_panel(stats))

    # ------------------------------------------------------------------
    # Slash 命令显示方法（委托给 _slash 模块）
    # ------------------------------------------------------------------

    def show_stats(self, stats: ContextStats) -> None:
        """显示详细统计（/stats 命令）。"""
        self._stop_live()
        _slash.show_stats(
            stats,
            self._cumulative_input,
            self._cumulative_output,
            self.model_name,
            self.console,
        )

    def show_config(self, config: Config) -> None:
        """显示当前配置（/config 命令）。"""
        self._stop_live()
        _slash.show_config(config, self.console)

    def show_history(self, messages: list[Message]) -> None:
        """显示对话历史概要（/history 命令）。"""
        self._stop_live()
        _slash.show_history(messages, self.console)

    def show_help(self) -> None:
        """显示帮助信息（/help 命令）。"""
        self._stop_live()
        _slash.show_help(self.console)

    def show_sessions(self, sessions: list[dict[str, Any]]) -> None:
        """显示最近会话列表（/sessions 命令）。"""
        self._stop_live()
        _slash.show_sessions(sessions, self.console)


__all__ = ["DisplayManager"]
