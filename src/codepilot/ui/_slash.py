"""Slash 命令显示方法。

从 DisplayManager 提取的 slash 命令渲染逻辑。
DisplayManager 委托此模块实现 /help, /config, /stats, /history, /sessions 等。
"""

from __future__ import annotations

import json
from typing import Any

from rich.panel import Panel
from rich.text import Text

from codepilot.config import Config
from codepilot.context.manager import ContextStats
from codepilot.cost.tracker import estimate_cost
from codepilot.providers.base import Message
from codepilot.ui._panels import mask_api_key


def show_stats(
    stats: ContextStats,
    cumulative_input: int,
    cumulative_output: int,
    model_name: str,
    console: Any,
) -> None:
    """显示详细统计（/stats 命令）。"""
    total = stats.get("total_tokens", 0)
    max_tokens = stats.get("max_tokens", 0)
    utilization = stats.get("utilization", 0.0)
    usage_percent = utilization * 100
    message_count = stats.get("message_count", 0)
    compression_count = stats.get("compression_count", 0)

    cost = estimate_cost(model_name, cumulative_input, cumulative_output)

    content = Text()
    content.append(Text("=== 会话统计 ===\n\n", style="bold cyan"))
    content.append(Text("Token 用量:\n", style="bold yellow"))
    content.append(Text(f"  累计 Input:  {cumulative_input:,}\n"))
    content.append(Text(f"  累计 Output: {cumulative_output:,}\n"))
    content.append(Text(f"  总计:        {cumulative_input + cumulative_output:,}\n\n"))

    content.append(Text("上下文:\n", style="bold yellow"))
    content.append(Text(f"  当前 token:  {total:,}\n"))
    content.append(Text(f"  最大 token:  {max_tokens:,}\n"))
    content.append(Text(f"  使用率:      {usage_percent:.1f}%\n"))
    content.append(Text(f"  消息数:      {message_count}\n"))
    content.append(Text(f"  压缩次数:    {compression_count}\n\n"))

    content.append(Text("费用:\n", style="bold yellow"))
    content.append(Text(f"  估算费用:    ${cost:.4f}\n"))

    console.print(Panel(content, title="Stats", border_style="cyan", padding=(0, 1)))


def show_config(config: Config, console: Any) -> None:
    """显示当前配置（/config 命令）。"""
    content = Text()
    content.append(Text("=== 当前配置 ===\n\n", style="bold cyan"))

    content.append(Text("Provider:\n", style="bold yellow"))
    content.append(Text(f"  provider: {config.provider}\n"))
    prov_cfg = config.providers[config.provider]
    api_key = prov_cfg.api_key.get_secret_value()
    content.append(Text(f"  model:    {prov_cfg.model}\n"))
    content.append(Text(f"  base_url: {prov_cfg.base_url}\n"))
    content.append(Text(f"  api_key:  {mask_api_key(api_key)}\n"))
    content.append(Text(f"  max_tokens: {prov_cfg.max_tokens}\n"))
    content.append(Text(f"  temperature: {prov_cfg.temperature}\n"))
    content.append(Text(f"  thinking: enabled={prov_cfg.thinking.enabled}\n"))
    content.append(Text("\n"))

    content.append(Text("Security:\n", style="bold yellow"))
    content.append(Text(f"  workspace_root: {config.security.workspace_root}\n"))
    content.append(Text(f"  allowed_dirs:   {config.security.allowed_dirs}\n"))
    content.append(
        Text(f"  require_approval_for: {config.security.require_approval_for}\n")
    )
    content.append(Text(f"  auto_approve_read: {config.security.auto_approve_read}\n"))
    content.append(
        Text(f"  command_whitelist_mode: {config.security.command_whitelist_mode}\n")
    )
    content.append(Text("\n"))

    content.append(Text("Context:\n", style="bold yellow"))
    content.append(Text(f"  max_tokens:            {config.context.max_tokens}\n"))
    content.append(
        Text(f"  compression_threshold: {config.context.compression_threshold}\n")
    )
    content.append(
        Text(f"  critical_threshold:    {config.context.critical_threshold}\n")
    )
    content.append(
        Text(f"  preserve_recent_turns: {config.context.preserve_recent_turns}\n")
    )
    content.append(
        Text(f"  compression_strategy:  {config.context.compression_strategy}\n")
    )
    content.append(
        Text(f"  save_full_history:     {config.context.save_full_history}\n")
    )
    content.append(Text("\n"))

    content.append(Text("UI:\n", style="bold yellow"))
    content.append(Text(f"  theme:            {config.ui.theme}\n"))
    content.append(Text(f"  show_token_usage: {config.ui.show_token_usage}\n"))
    content.append(Text(f"  show_cost_estimate: {config.ui.show_cost_estimate}\n"))
    content.append(Text(f"  show_tool_calls:  {config.ui.show_tool_calls}\n"))
    content.append(Text(f"  show_thinking:    {config.ui.show_thinking}\n"))
    content.append(Text(f"  max_diff_lines:   {config.ui.max_diff_lines}\n"))

    console.print(Panel(content, title="Config", border_style="cyan", padding=(0, 1)))


def show_history(messages: list[Message], console: Any) -> None:  # noqa: PLR0915
    """显示对话历史概要（/history 命令）。"""
    if not messages:
        console.print(
            Panel(
                Text("(无对话历史)", style="dim italic"),
                title="History",
                border_style="cyan",
                padding=(0, 1),
            )
        )
        return

    content = Text()
    content.append(
        Text(
            f"=== 对话历史 ({len(messages)} 条消息) ===\n\n",
            style="bold cyan",
        )
    )

    for i, msg in enumerate(messages, 1):
        role = msg.role
        msg_content = msg.content

        if isinstance(msg_content, str):
            text = msg_content
        elif isinstance(msg_content, list):
            parts: list[str] = []
            for block in msg_content:
                if isinstance(block, dict):
                    block_type = block.get("type", "")
                    if block_type == "text":
                        parts.append(block.get("text", ""))
                    elif block_type == "tool_use":
                        parts.append(f"[tool_use: {block.get('name', '')}]")
                    elif block_type == "tool_result":
                        parts.append("[tool_result]")
                    else:
                        parts.append(f"[{block_type}]")
                elif isinstance(block, str):
                    parts.append(block)
            text = " ".join(parts)
        elif isinstance(msg_content, dict):
            text = json.dumps(msg_content, ensure_ascii=False)[:200]
        else:
            text = str(msg_content)

        if len(text) > 100:
            text = text[:97] + "..."

        role_style = "cyan"
        if role == "user":
            role_style = "bold cyan"
        elif role == "assistant":
            role_style = "bold green"
        elif role == "tool":
            role_style = "yellow"
        elif role == "system":
            role_style = "dim"

        content.append(Text(f"{i}. [{role}] ", style=role_style))
        content.append(Text(text))
        if i < len(messages):
            content.append("\n")

    console.print(Panel(content, title="History", border_style="cyan", padding=(0, 1)))


def show_help(console: Any) -> None:
    """显示帮助信息（/help 命令）。"""
    content = Text()
    content.append(Text("=== 可用命令 ===\n\n", style="bold cyan"))
    commands: list[tuple[str, str]] = [
        ("/help", "显示此帮助信息"),
        ("/config", "显示当前配置"),
        ("/stats", "显示详细统计（token、工具调用、费用）"),
        ("/clear", "清空对话历史"),
        ("/compact", "手动触发上下文压缩"),
        ("/history", "显示对话历史概要"),
        ("/model <name>", "切换模型"),
        ("/provider <p>", "切换 provider（见 /providers）"),
        ("/providers", "显示所有已配置的 provider"),
        ("/approve", "切换自动批准模式（YOLO 模式）"),
        ("/undo", "撤销最近的文件操作（可连续执行多步）"),
        ("/rollback <N>", "回退到第 N 轮对话"),
        ("/plan", "显示当前执行计划"),
        ("/code", "切换到编码模式（全部工具可用）"),
        ("/ask", "切换到问答模式（仅只读）"),
        ("/mode [code|ask|plan]", "切换 Agent 模式"),
        ("/sessions", "显示最近 10 个会话"),
        ("/export [md|json]", "导出当前会话到文件"),
        ("/debug [on|off|context|tools]", "调试模式控制"),
        ("/cost", "显示本次会话费用估算"),
        ("/quit 或 /exit", "退出"),
    ]
    for cmd, desc in commands:
        content.append(Text(f"  {cmd:<20}", style="bold yellow"))
        content.append(Text(f" {desc}\n"))

    console.print(Panel(content, title="Help", border_style="cyan", padding=(0, 1)))


def show_sessions(sessions: list[dict[str, Any]], console: Any) -> None:
    """显示最近会话列表（/sessions 命令）。"""
    if not sessions:
        console.print(
            Panel(
                Text("(无历史会话)", style="dim italic"),
                title="Sessions",
                border_style="cyan",
                padding=(0, 1),
            )
        )
        return

    content = Text()
    content.append(Text(f"=== 最近 {len(sessions)} 个会话 ===\n\n", style="bold cyan"))
    content.append(
        Text(
            f"{'#':<4} {'Session ID':<24} {'时间':<26} {'轮次':<6} {'Token'}\n",
            style="bold yellow",
        )
    )

    for i, record in enumerate(sessions, 1):
        session_id = record.get("session_id", "")
        start_time = record.get("start_time", "")[:19]
        messages = record.get("messages", [])
        turns = sum(1 for m in messages if m.get("role") == "user")
        token_usage = record.get("token_usage", {})
        total_tokens = token_usage.get("total", 0)
        content.append(
            Text(
                f"{i:<4} {session_id:<24} {start_time:<26} {turns:<6} {total_tokens}\n"
            )
        )

    console.print(Panel(content, title="Sessions", border_style="cyan", padding=(0, 1)))
