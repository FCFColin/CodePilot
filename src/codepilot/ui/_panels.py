"""面板渲染辅助函数。

从 display.py 提取的独立面板构建逻辑，减少 DisplayManager 的体积。
"""

from __future__ import annotations

import json
from typing import Any

from rich.panel import Panel
from rich.text import Text


def format_arguments(arguments: dict[str, Any]) -> str:
    """将工具参数字典格式化为紧凑字符串。"""
    if not arguments:
        return ""
    parts: list[str] = []
    for key, value in arguments.items():
        if isinstance(value, str):
            display = value if len(value) <= 80 else value[:77] + "..."
            parts.append(f'{key}="{display}"')
        elif isinstance(value, int | float | bool):
            parts.append(f"{key}={value}")
        elif value is None:
            parts.append(f"{key}=None")
        else:
            json_str = json.dumps(value, ensure_ascii=False)
            if len(json_str) > 100:
                json_str = json_str[:97] + "..."
            parts.append(f"{key}={json_str}")
    return ", ".join(parts)


def mask_api_key(api_key_str: str) -> str:
    """掩码 API Key，仅显示后 4 位。"""
    if not api_key_str:
        return "(未设置)"
    if len(api_key_str) <= 4:
        return "****"
    return "***" + api_key_str[-4:]


def build_tool_call_panel(name: str, arguments: dict[str, Any]) -> Panel:
    """构建工具调用面板。"""
    args_str = format_arguments(arguments)
    content = Text()
    content.append(Text(f"🔧 {name}", style="bold yellow"))
    if args_str:
        content.append(Text(f"({args_str})", style="yellow"))
    return Panel(
        content,
        title="工具调用",
        border_style="yellow",
        padding=(0, 1),
    )


def build_tool_result_panel(
    name: str, result: str, success: bool, max_lines: int
) -> Panel:
    """构建工具结果面板。"""
    lines = result.splitlines()
    truncated = len(lines) > max_lines
    visible_lines = lines[:max_lines]

    content = Text()
    status_icon = "✅" if success else "❌"
    status_style = "green" if success else "red"
    content.append(Text(f"{status_icon} {name} 结果:\n", style=f"bold {status_style}"))
    for i, line in enumerate(visible_lines):
        content.append(Text(line))
        if i < len(visible_lines) - 1:
            content.append("\n")

    if truncated:
        omitted = len(lines) - max_lines
        content.append("\n")
        content.append(f"... [{omitted} more lines omitted]", style="dim italic")

    return Panel(
        content,
        title="工具结果",
        border_style="blue" if success else "red",
        padding=(0, 1),
    )


def build_error_panel(error: str) -> Panel:
    """构建错误面板。"""
    content = Text(f"❌ {error}", style="bold red")
    return Panel(
        content,
        title="Error",
        border_style="red",
        padding=(0, 1),
    )


def build_security_block_panel(operation: str, reason: str) -> Panel:
    """构建安全拒绝面板。"""
    content = Text()
    content.append(Text("🛑 ", style="bold red"))
    content.append(Text(f"Operation: {operation}\n", style="bold"))
    content.append(Text(f"Reason:    {reason}", style="red"))
    return Panel(
        content,
        title="🛑 SECURITY BLOCK",
        border_style="red",
        padding=(0, 1),
    )


def build_compression_panel(stats: dict[str, Any]) -> Panel:
    """构建上下文压缩通知面板。"""
    before = stats.get("before_tokens", 0)
    after = stats.get("after_tokens", 0)
    strategy = stats.get("strategy", "unknown")
    messages_compressed = stats.get("messages_compressed", 0)

    reduction = 0.0
    if before > 0:
        reduction = (1 - after / before) * 100

    content = Text()
    content.append(Text(f"Strategy:   {strategy}\n", style="cyan"))
    content.append(Text(f"Compressed: {messages_compressed} messages\n", style="cyan"))
    content.append(Text(f"Before:     {before:,} tokens\n", style="yellow"))
    content.append(Text(f"After:      {after:,} tokens ", style="green"))
    content.append(Text(f"({reduction:.1f}% reduction)", style="bold green"))

    return Panel(
        content,
        title="📦 Context Compression",
        border_style="magenta",
        padding=(0, 1),
    )


def build_user_input_panel(text: str) -> Panel:
    """构建用户输入面板。"""
    content = Text(f"You › {text}", style="cyan")
    return Panel(
        content,
        title="用户输入",
        border_style="cyan",
        padding=(0, 1),
    )
