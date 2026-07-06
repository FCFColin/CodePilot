"""Slash 命令处理器（路由层）。

按功能域拆分命令 handler 到 commands/ 子包，本模块仅保留路由分发逻辑。
"""

from typing import TYPE_CHECKING, cast

from codepilot.commands._context import CommandContext
from codepilot.commands.basic import BasicCommands
from codepilot.commands.debug import DebugCommands
from codepilot.commands.mcp import MCPCommands
from codepilot.commands.memory import MemoryCommands
from codepilot.commands.goal import GoalCommands
from codepilot.commands.plan import PlanCommands
from codepilot.commands.provider import ProviderCommands
from codepilot.commands.security import _DEFAULT_APPROVAL_OPS, SecurityCommands
from codepilot.commands.session import SessionCommands
from codepilot.commands.worktree import WorktreeCommands
from codepilot.tools._impl._formatting import DEFAULT_APPROVAL_OPS

_DEFAULT_APPROVAL_OPS.extend(list(DEFAULT_APPROVAL_OPS))


class SlashCommandHandler:
    """REPL slash 命令路由与 handler 集合。"""

    def __init__(self, ctx: CommandContext) -> None:
        self.ctx = ctx
        self._basic = BasicCommands(ctx)
        self._session = SessionCommands(ctx)
        self._provider = ProviderCommands(ctx)
        self._security = SecurityCommands(ctx)
        self._mcp = MCPCommands(ctx)
        self._memory = MemoryCommands(ctx)
        self._debug = DebugCommands(ctx)
        self._plan = PlanCommands(ctx)
        self._worktree = WorktreeCommands(ctx)
        self._goal: GoalCommands | None = None

    def set_goal_commands(self, goal_commands: GoalCommands) -> None:
        """延迟绑定 GoalCommands（由 App 在创建 SlashCommandHandler 后注入）。"""
        self._goal = goal_commands

    # handler 方法名 → 子命令对象属性名
    _HANDLER_ROUTES: dict[str, str] = {
        "handle_quit": "_basic",
        "handle_help": "_basic",
        "handle_config": "_basic",
        "handle_stats": "_basic",
        "handle_clear": "_basic",
        "handle_history": "_basic",
        "handle_undo": "_basic",
        "handle_sessions": "_session",
        "handle_export_command": "_session",
        "handle_rollback_command": "_session",
        "handle_compact": "_session",
        "handle_agent_command": "_basic",
        "handle_mode_command": "_basic",
        "handle_code_command": "_basic",
        "handle_ask_command": "_basic",
        "handle_model_command": "_provider",
        "handle_provider_command": "_provider",
        "handle_providers_command": "_provider",
        "handle_approve_command": "_security",
        "handle_mcp_command": "_mcp",
        "handle_memory_command": "_memory",
        "handle_debug_command": "_debug",
        "handle_plan_command": "_plan",
        "handle_worktree": "_worktree",
        "handle_goal": "_goal",
    }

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
        "/agent": "handle_agent_command",
        "/mode": "handle_mode_command",
        "/ask": "handle_mode_command",
        "/code": "handle_mode_command",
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
        "/code": "handle_code_command",
        "/ask": "handle_ask_command",
        "/subagents": "handle_subagents",
        "/worktree": "handle_worktree",
        "/goal": "handle_goal",
    }

    def __getattr__(self, name: str):
        sub_attr = self._HANDLER_ROUTES.get(name)
        if sub_attr is not None:
            sub_obj = object.__getattribute__(self, sub_attr)
            impl = getattr(sub_obj, name, None)
            if impl is not None:
                return impl
        raise AttributeError(
            f"'{type(self).__name__}' object has no attribute '{name}'"
        )

    async def handle(self, command: str) -> bool:
        """处理 slash 命令（路由分发器）。"""
        parts = command.strip().split(None, 1)
        cmd = parts[0].lower() if parts else ""
        arg = parts[1].strip() if len(parts) > 1 else ""

        handler_name = self.SLASH_COMMAND_MAP.get(cmd)
        if handler_name is not None:
            handler = getattr(self, handler_name)
            return cast(bool, await handler(arg))

        await self.ctx.display.on_error(f"未知命令: {cmd}（输入 /help 查看可用命令）")
        return False

    async def handle_cost(self, arg: str) -> bool:
        """处理 /cost 命令。"""
        report = self.ctx.cost_tracker.format_report()
        self.ctx.display.console.print(f"[cyan]{report}[/cyan]")
        return False

    async def handle_subagents(self, arg: str) -> bool:
        """处理 /subagents 命令 — 列出子代理。"""
        from codepilot.subagent import get_default, get_tracker

        registry = get_default()
        tracker = get_tracker()

        lines = ["=== 子代理 ==="]
        for agent in registry.list():
            lines.append(f"  {agent.name}: {agent.description}")

        active = tracker.active
        if active:
            names = ", ".join(tracker.active_names)
            lines.append(f"\n运行中: {names}")
        else:
            lines.append("\n运行中: (无)")

        self.ctx.display.console.print("\n".join(lines))
        return False


__all__ = ["SlashCommandHandler"]
