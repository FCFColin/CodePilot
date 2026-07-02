"""Deep dry-run 模式：模拟 Agent 循环而不实际调用 LLM 或执行工具。

提供 ``run_deep_dry_run()`` 函数，在 ``--deep-dry-run`` 模式下被调用。

覆盖的表现：
1. 实际构建上下文（ContextManager），但不发送给 provider
2. 显示完整的系统提示、上下文消息树、工具定义 JSON
3. 显示 sandbox 验证结果和审批要求
4. 显示估算的 token 用量和成本
5. 交互式推进（按回车继续、q 退出）
"""

from __future__ import annotations

import json
import sys
from typing import TYPE_CHECKING, Any

from codepilot.cost.tracker import estimate_cost

if TYPE_CHECKING:
    from codepilot.app import App

_DRY_RUN_BANNER = """
╔══════════════════════════════════════════════════════════╗
║              CodePilot — Deep Dry Run                   ║
║  Preview mode. No API calls, no file modifications.     ║
╚══════════════════════════════════════════════════════════╝
"""


def _print_separator(char: str = "─", width: int = 60) -> None:
    print(char * width)


def _print_section(title: str, content: str, indent: int = 0) -> None:
    prefix = " " * indent
    print(f"\n{prefix}── {title} ─{'─' * max(2, 56 - len(title) - indent)}")
    if content:
        for line in content.split("\n"):
            print(f"{prefix}  {line}")
    print()


def _prompt_continue() -> bool:
    """提示用户继续或退出，返回 True 继续。"""
    try:
        val = input("  [Dry-Run] Press Enter to continue, 'q' to quit: ").strip().lower()
    except (EOFError, KeyboardInterrupt):
        print()
        return False
    if val == "q":
        return False
    return True


async def run_deep_dry_run(app: App, prompt: str) -> None:
    """Deep dry-run 主入口：模拟 Agent 循环的各个阶段。

    Args:
        app: CodePilot App 实例。
        prompt: 用户提示词。
    """
    system_prompt = app._system_prompt
    model_name = app.config.providers[app.config.provider].model

    print(_DRY_RUN_BANNER)

    # ── 阶段 1：配置摘要 ──
    _print_section("Configuration", (
        f"Provider:  {app.config.provider}\n"
        f"Model:     {model_name}\n"
        f"Workspace: {app.config.security.workspace_root}\n"
        f"YOLO mode: {'ON' if not app.config.security.require_approval_for else 'OFF'}\n"
        f"Sandbox:   {'enabled' if app.sandbox else 'N/A'}"
    ))

    if not _prompt_continue():
        return

    # ── 阶段 2：系统提示 + RepoMap ──
    effective_prompt = system_prompt
    has_repomap = False
    if app.repo_mapper and app.repo_mapper.is_available():
        try:
            map_text = app.repo_mapper.build_for_query(prompt)
            if map_text:
                effective_prompt = f"{system_prompt}\n\n## 当前仓库结构摘要\n{map_text}"
                has_repomap = True
        except Exception:
            pass

    lines = [f"  Length: {len(effective_prompt)} chars"]
    if has_repomap:
        lines.append("  Includes RepoMap: yes")
    _print_section("System Prompt", effective_prompt)
    _print_section("System Prompt Info", "\n".join(lines))

    if not _prompt_continue():
        return

    # ── 阶段 3：用户输入 + 注入检测 ──
    from codepilot.agent.loop import AgentLoop
    injection_hits = []
    for pat in AgentLoop._INJECTION_PATTERNS:
        if pat.search(prompt):
            injection_hits.append(pat.pattern)

    input_info = f"  Length: {len(prompt)} chars"
    if injection_hits:
        input_info += f"\n  ⚠ Injection patterns detected: {len(injection_hits)}"
    _print_section("User Input", prompt)
    _print_section("User Input Info", input_info)

    if not _prompt_continue():
        return

    # ── 阶段 4：工具定义 ──
    tools = app.agent_loop._get_tools_format()
    tool_names = [t.get("function", t).get("name", "?") for t in tools]
    tool_count = len(tools)

    idempotent_tools: list[str] = []
    non_idempotent_tools: list[str] = []
    for t in app.tool_registry.list_tools():
        if getattr(t, "idempotent", False):
            idempotent_tools.append(t.name)
        else:
            non_idempotent_tools.append(t.name)

    tool_info = (
        f"  Total tools: {tool_count}\n"
        f"  Read-only (idempotent): {', '.join(idempotent_tools) or 'none'}\n"
        f"  Mutating: {', '.join(non_idempotent_tools) or 'none'}\n"
    )
    if app.config.security.require_approval_for:
        approval_ops = app.config.security.require_approval_for
        tool_info += f"  Requires approval: {', '.join(approval_ops)}\n"

    _print_section("Tool Definitions", json.dumps(tools, indent=2, ensure_ascii=False))
    _print_section("Tool Summary", tool_info)

    if not _prompt_continue():
        return

    # ── 阶段 5：上下文构建（实际调用 ContextManager）──
    sanitized = app.agent_loop._sanitize_user_input(prompt)
    await app.context_manager.add_message("user", sanitized)

    context = await app.context_manager.get_context()
    context_msg_count = len(context)
    context_token_total = sum(
        len(json.dumps(m, ensure_ascii=False)) // 4
        for m in context
    )

    msg_tree_parts: list[str] = []
    for i, msg in enumerate(context):
        role = msg.get("role", "?")
        content = msg.get("content", "")
        content_str = str(content)
        est_tokens = len(content_str) // 4
        preview = content_str[:80].replace("\n", " ")
        if len(content_str) > 80:
            preview += "..."
        msg_tree_parts.append(f"  [{i}] {role} ({est_tokens} tok): {preview}")

    context_info = (
        f"  Messages: {context_msg_count}\n"
        f"  Est. tokens: ~{context_token_total:,}\n"
        f"  Context tree:\n" + "\n".join(msg_tree_parts)
    )

    _print_section("Context Messages", "\n".join(
        json.dumps(m, ensure_ascii=False, indent=2)
        for m in (context[:3] if len(context) > 3 else context)
    ))
    if len(context) > 3:
        _print_section("Context Messages (continued)", f"... and {len(context) - 3} more messages (use --verbose to show all)")

    _print_section("Context Summary", context_info)

    # ── 阶段 6：成本估算 ──
    est_input_tokens = context_token_total
    est_output_tokens = 4096  # 保守估计单轮输出
    cost = estimate_cost(model_name, est_input_tokens, est_output_tokens)

    cost_info = (
        f"  Input tokens:  ~{est_input_tokens:,}\n"
        f"  Output tokens: ~{est_output_tokens:,} (estimated max)\n"
        f"  Est. cost:     ${cost:.6f}\n"
        f"  Price model:   {model_name}"
    )
    _print_section("Estimated Cost", cost_info)

    if not _prompt_continue():
        return

    # ── 阶段 7：工具执行模拟 ──
    _print_section("Tool Execution Simulation",
        "In a real run, the LLM would now receive the context above\n"
        "and decide which tools to call. The following shows what would\n"
        "happen for each available tool:\n"
    )

    for tool in app.tool_registry.list_tools():
        is_idempotent = getattr(tool, "idempotent", False)
        needs_approval = tool.name in app.config.security.require_approval_for if hasattr(app.config.security, "require_approval_for") else False
        params = tool.get_parameters() if hasattr(tool, "get_parameters") else {}

        tool_preview = (
            f"  ── {tool.name} ──\n"
            f"    Description: {tool.description}\n"
            f"    Read-only:   {'yes' if is_idempotent else 'no'}\n"
            f"    Approval:    {'required' if needs_approval else 'auto'}\n"
        )

        # 验证演示
        param_keys = list(params.get("properties", {}).keys()) if isinstance(params, dict) else []
        if param_keys:
            tool_preview += f"    Parameters:  {', '.join(param_keys[:6])}"
            if len(param_keys) > 6:
                tool_preview += f", ... ({len(param_keys)} total)"

        _print_section(tool.name, tool_preview, indent=0)

    # ── 阶段 8：最终汇总 ──
    print("\n" + "=" * 60)
    print("  Deep Dry-Run Summary")
    print("=" * 60)
    print(f"  Provider:        {app.config.provider}")
    print(f"  Model:           {model_name}")
    print(f"  Tools available: {tool_count}")
    print(f"  Context msgs:    {context_msg_count}")
    print(f"  Est. input tok:  ~{est_input_tokens:,}")
    print(f"  Est. cost:       ${cost:.6f}")
    print(f"  RepoMap:         {'yes' if has_repomap else 'no'}")
    print(f"  Injection hits:  {len(injection_hits)}")
    print()
    print("  No API calls were made. No files were modified.")
    print("  This was a simulation only.")
    print("=" * 60)
