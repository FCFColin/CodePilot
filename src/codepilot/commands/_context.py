"""命令上下文 — 命令处理所需的最小依赖集合。"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Callable


@dataclass
class CommandContext:
    """命令处理上下文，替代完整的 App 引用。"""
    agent_loop: Any
    config: Any
    display: Any
    provider: Any
    sandbox: Any
    approval: Any
    context_manager: Any
    tool_registry: Any
    session_manager: Any
    session_storage: Any
    session_exporter: Any
    mcp_manager: Any
    memory_manager: Any
    undo_tracker: Any
    git_manager: Any
    token_counter: Any
    cost_tracker: Any
    hook_registry: Any
    audit_logger: Any = None
    recreate_provider_and_loop: Callable[[], Any] | None = None
