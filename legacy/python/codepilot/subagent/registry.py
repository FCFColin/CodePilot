from __future__ import annotations

import structlog

from codepilot.subagent.base import Subagent

logger = structlog.get_logger(__name__)


class SubagentRegistry:
    """子代理注册表。管理注册、查找和列出所有子代理。"""

    def __init__(self) -> None:
        self._agents: dict[str, Subagent] = {}

    def register(self, agent: Subagent) -> None:
        """注册子代理。同名覆盖。"""
        logger.debug("注册子代理", name=agent.name)
        self._agents[agent.name] = agent

    def get(self, name: str) -> Subagent | None:
        """按名称查找子代理。"""
        return self._agents.get(name)

    def list(self) -> list[Subagent]:
        """列出所有已注册子代理。"""
        return list(self._agents.values())

    def names(self) -> list[str]:
        """返回所有子代理名称（排序后）。"""
        return sorted(self._agents)


_default: SubagentRegistry | None = None


def get_default() -> SubagentRegistry:
    """获取全局默认注册表（懒初始化）。"""
    global _default
    if _default is None:
        _default = SubagentRegistry()
    return _default


def set_default(registry: SubagentRegistry) -> None:
    """设置全局默认注册表。"""
    global _default
    _default = registry
