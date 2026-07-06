"""Agent 注册表。

管理所有可用 Agent 的注册和查找。支持从 YAML 配置加载自定义 Agent。
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import structlog

from codepilot.agent.pipeline import ACT_MODE, PLAN_MODE, ModeConfig

logger = structlog.get_logger(__name__)


@dataclass
class AgentInfo:
    """Agent 定义信息。

    Attributes:
        name: Agent 名称，唯一标识。
        description: 简短的用途描述。
        mode: "primary"（主模式, 用户可切换）| "hidden"（系统内部使用）。
        system_prompt: 自定义 system prompt，空则使用内置默认。
        permission_rules: 权限规则，{"tool_name": "allow"|"ask"|"deny"}。
        model_override: 可选的模型覆盖名（在 providers 中定义）。
        max_tool_calls: 单轮最大工具调用次数。
    """

    name: str
    description: str = ""
    mode: str = "primary"
    system_prompt: str = ""
    permission_rules: dict[str, str | dict[str, str]] = field(default_factory=dict)
    model_override: str | None = None
    max_tool_calls: int = 25


class AgentRegistry:
    """Agent 注册表。管理所有可用 Agent 的注册、查找和模式转换。"""

    def __init__(self) -> None:
        self._agents: dict[str, AgentInfo] = {}
        self._register_builtins()

    def _register_builtins(self) -> None:
        self.register(AgentInfo(
            name="code",
            description="默认编码 Agent，完整工具访问权限",
            mode="primary",
            system_prompt="",
        ))
        self.register(AgentInfo(
            name="plan",
            description="计划 Agent，仅使用只读工具，用于制定方案",
            mode="primary",
            permission_rules={"edit": {"*": "deny"}, "write": {"*": "deny"}},
            max_tool_calls=5,
        ))

    def register(self, agent: AgentInfo) -> None:
        """注册 Agent。同名覆盖。"""
        logger.debug("注册 agent", name=agent.name)
        self._agents[agent.name] = agent

    def get(self, name: str) -> AgentInfo | None:
        """按名称查找 Agent。"""
        return self._agents.get(name)

    def list(self) -> list[AgentInfo]:
        """列出所有 primary Agent（用户可切换的）。"""
        return [a for a in self._agents.values() if a.mode == "primary"]

    def list_all(self) -> list[AgentInfo]:
        """列出所有 Agent（包括 hidden）。"""
        return list(self._agents.values())

    def to_mode_config(self, info: AgentInfo) -> ModeConfig:
        """将 AgentInfo 转换为 AgentLoop 可用的 ModeConfig。

        根据 permission_rules 自动生成 tool_filter，
        只保留允许的工具。
        """
        if info.permission_rules:
            from codepilot_security.ruleset import from_config, evaluate_action, PermissionAction

            rules = from_config(info.permission_rules)
            def tool_filter(tools):
                allowed = []
                for t in tools:
                    action = evaluate_action(t.name, "*", rules)
                    if action != PermissionAction.DENY:
                        allowed.append(t)
                return allowed
            return ModeConfig(
                name=info.name,
                system_prompt=info.system_prompt or ACT_MODE.system_prompt,
                tool_filter=tool_filter,
                max_tool_calls_per_turn=info.max_tool_calls,
            )
        if info.name == "plan":
            return ModeConfig(
                name="plan",
                system_prompt=info.system_prompt or PLAN_MODE.system_prompt,
                only_readonly=True,
                max_tool_calls_per_turn=info.max_tool_calls or 5,
            )
        return ModeConfig(
            name=info.name,
            system_prompt=info.system_prompt or ACT_MODE.system_prompt,
            max_tool_calls_per_turn=info.max_tool_calls,
        )
