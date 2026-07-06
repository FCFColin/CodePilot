"""REPL slash 命令子包。

按功能域拆分命令 handler：
- basic: /quit, /exit, /help, /config, /stats, /clear, /history, /undo
- session: /sessions, /export, /rollback, /compact
- provider: /model, /provider, /providers
- security: /approve
- mcp: /mcp
- memory: /memory
- debug: /debug
- plan: /plan
"""

from codepilot.commands.basic import BasicCommands
from codepilot.commands.debug import DebugCommands
from codepilot.commands.mcp import MCPCommands
from codepilot.commands.memory import MemoryCommands
from codepilot.commands.plan import PlanCommands
from codepilot.commands.provider import ProviderCommands
from codepilot.commands.security import SecurityCommands
from codepilot.commands.session import SessionCommands
from codepilot.commands.worktree import WorktreeCommands

__all__ = [
    "BasicCommands",
    "DebugCommands",
    "MemoryCommands",
    "MCPCommands",
    "PlanCommands",
    "ProviderCommands",
    "SecurityCommands",
    "SessionCommands",
    "WorktreeCommands",
]
