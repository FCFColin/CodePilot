"""Slash 命令处理器（路由层）。

按功能域拆分命令 handler 到 commands/ 子包，本模块仅保留路由分发逻辑。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, cast

from codepilot.commands.basic import BasicCommands
from codepilot.commands.debug import DebugCommands
from codepilot.commands.memory import MemoryCommands
from codepilot.commands.mcp import MCPCommands
from codepilot.commands.plan import PlanCommands
from codepilot.commands.provider import ProviderCommands
from codepilot.commands.security import SecurityCommands, _DEFAULT_APPROVAL_OPS
from codepilot.commands.session import SessionCommands
from codepilot.tools.registry import DEFAULT_APPROVAL_OPS

if TYPE_CHECKING:
    from codepilot.app import App

_DEFAULT_APPROVAL_OPS.extend(list(DEFAULT_APPROVAL_OPS))


class SlashCommandHandler:
    """REPL slash 命令路由与 handler 集合。"""

    def __init__(self, app: App) -> None:
        self.app = app
        self._basic = BasicCommands(app)
        self._session = SessionCommands(app)
        self._provider = ProviderCommands(app)
        self._security = SecurityCommands(app)
        self._mcp = MCPCommands(app)
        self._memory = MemoryCommands(app)
        self._debug = DebugCommands(app)
        self._plan = PlanCommands(app)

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
    }

    async def handle(self, command: str) -> bool:
        """处理 slash 命令（路由分发器）。"""
        parts = command.strip().split(None, 1)
        cmd = parts[0].lower() if parts else ""
        arg = parts[1].strip() if len(parts) > 1 else ""

        handler_name = self.SLASH_COMMAND_MAP.get(cmd)
        if handler_name is not None:
            handler = getattr(self, handler_name)
            return cast(bool, await handler(arg))

        await self.app.display.on_error(f"未知命令: {cmd}（输入 /help 查看可用命令）")
        return False

    # ---- 委托到 commands/ 子包 ----

    async def handle_quit(self, arg: str) -> bool:
        return await self._basic.handle_quit(arg)

    async def handle_help(self, arg: str) -> bool:
        return await self._basic.handle_help(arg)

    async def handle_config(self, arg: str) -> bool:
        return await self._basic.handle_config(arg)

    async def handle_stats(self, arg: str) -> bool:
        return await self._basic.handle_stats(arg)

    async def handle_clear(self, arg: str) -> bool:
        return await self._basic.handle_clear(arg)

    async def handle_history(self, arg: str) -> bool:
        return await self._basic.handle_history(arg)

    async def handle_undo(self, arg: str) -> bool:
        return await self._basic.handle_undo(arg)

    async def handle_sessions(self, arg: str) -> bool:
        return await self._session.handle_sessions(arg)

    async def handle_export_command(self, arg: str) -> bool:
        return await self._session.handle_export_command(arg)

    async def handle_rollback_command(self, arg: str) -> bool:
        return await self._session.handle_rollback_command(arg)

    async def handle_compact(self, arg: str) -> bool:
        return await self._session.handle_compact(arg)

    async def handle_model_command(self, arg: str) -> bool:
        return await self._provider.handle_model_command(arg)

    async def handle_provider_command(self, arg: str) -> bool:
        return await self._provider.handle_provider_command(arg)

    async def handle_providers_command(self, arg: str) -> bool:
        return await self._provider.handle_providers_command(arg)

    async def handle_approve_command(self, arg: str) -> bool:
        return await self._security.handle_approve_command(arg)

    async def handle_mcp_command(self, arg: str) -> bool:
        return await self._mcp.handle_mcp_command(arg)

    async def handle_memory_command(self, arg: str) -> bool:
        return await self._memory.handle_memory_command(arg)

    async def handle_debug_command(self, arg: str) -> bool:
        return await self._debug.handle_debug_command(arg)

    async def handle_plan_command(self, arg: str) -> bool:
        return await self._plan.handle_plan_command(arg)

    async def handle_cost(self, arg: str) -> bool:
        """处理 /cost 命令。"""
        report = self.app._cost_tracker.format_report()
        self.app.display.console.print(f"[cyan]{report}[/cyan]")
        return False


__all__ = ["SlashCommandHandler"]