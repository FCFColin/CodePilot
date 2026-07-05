"""Agent 角色管理。

实现多 Agent 角色分离: code（读写）、ask（只读问答）、plan（只读规划）。
每个角色映射到 ModeConfig，通过 switch_mode 切换。
"""

from __future__ import annotations

from dataclasses import dataclass, field

import structlog

from codepilot.agent.prompts import ASK_SYSTEM_PROMPT, DEFAULT_SYSTEM_PROMPT, PLAN_SYSTEM_PROMPT

logger = structlog.get_logger(__name__)


@dataclass
class AgentRole:
    """Agent 角色定义。

    Attributes:
        name: 角色标识名 (code / ask / plan)。
        display: 显示名称。
        description: 简短描述。
        system_prompt: 角色特定系统提示。
        denied_tool_names: 禁用的工具名称集合（空=不限制）。
    """

    name: str
    display: str
    description: str
    system_prompt: str = DEFAULT_SYSTEM_PROMPT
    denied_tool_names: set[str] = field(default_factory=set)

    def is_tool_allowed(self, tool_name: str) -> bool:
        return tool_name not in self.denied_tool_names


# 预定义角色
ROLE_CODE = AgentRole(
    name="code",
    display="Code",
    description="默认模式 — 完整读写权限",
    system_prompt=DEFAULT_SYSTEM_PROMPT,
)

ROLE_ASK = AgentRole(
    name="ask",
    display="Ask",
    description="只读问答 — 仅可查看代码",
    system_prompt=ASK_SYSTEM_PROMPT,
    denied_tool_names={"write_file", "edit_file", "bash", "shell_exec"},
)

ROLE_PLAN = AgentRole(
    name="plan",
    display="Plan",
    description="只读规划 — 设计方案后需用户确认",
    system_prompt=PLAN_SYSTEM_PROMPT,
    denied_tool_names={"write_file", "edit_file", "bash", "shell_exec"},
)


_BUILTIN_ROLES: dict[str, AgentRole] = {
    "code": ROLE_CODE,
    "ask": ROLE_ASK,
    "plan": ROLE_PLAN,
}


def get_role(name: str) -> AgentRole:
    """按名称获取内置角色，未知名称回退到 code。"""
    return _BUILTIN_ROLES.get(name, ROLE_CODE)


def get_all_roles() -> list[AgentRole]:
    return list(_BUILTIN_ROLES.values())


__all__ = [
    "AgentRole",
    "ROLE_CODE",
    "ROLE_ASK",
    "ROLE_PLAN",
    "get_role",
    "get_all_roles",
]
