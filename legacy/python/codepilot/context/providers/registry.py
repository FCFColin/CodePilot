from __future__ import annotations

from typing import Any

import structlog

from codepilot.context.providers.base import ContextProvider, SystemContext

logger = structlog.get_logger(__name__)


class ContextProviderRegistry:
    """上下文提供者注册表。

    管理所有可用的 ContextProvider，支持按名称查询、
    按配置筛选活跃提供者，并构建 SystemContext 实例。
    """

    def __init__(self) -> None:
        self._providers: dict[str, ContextProvider] = {}

    def register(self, provider: ContextProvider) -> None:
        if not isinstance(provider, ContextProvider):
            raise TypeError(f"Expected ContextProvider, got {type(provider).__name__}")
        if provider.name in self._providers:
            logger.warning("覆盖已注册的 ContextProvider", name=provider.name)
        self._providers[provider.name] = provider
        logger.debug("ContextProvider 已注册", name=provider.name)

    def get(self, name: str) -> ContextProvider | None:
        return self._providers.get(name)

    def all(self) -> list[ContextProvider]:
        return list(self._providers.values())

    def build_system_context(self, enabled_names: set[str] | None = None) -> SystemContext:
        """按启用的提供者名构建 SystemContext。

        Args:
            enabled_names: 启用白名单，None 表示启用所有已注册的提供者。
        """
        ctx = SystemContext()
        for name, provider in self._providers.items():
            if enabled_names is None or name in enabled_names:
                ctx.register(provider)
        return ctx

    def __contains__(self, name: str) -> bool:
        return name in self._providers
