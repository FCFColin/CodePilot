from __future__ import annotations

from typing import Any, Protocol, runtime_checkable


@runtime_checkable
class ContextProvider(Protocol):
    """上下文提供者接口。

    每个提供者贡献一段文本上下文，由 SystemContext 聚合渲染。
    支持以下协议方法：
    - get_content: 返回渲染后的上下文文本（必需）
    - should_refresh: 可选，判断是否需要重新加载（默认 True）
    """

    name: str
    description: str

    async def get_content(self) -> str:
        ...

    async def should_refresh(self) -> bool:
        return True


class SystemContext:
    """系统上下文聚合器。

    管理一组 ContextProvider，按注册顺序渲染所有活跃提供者的内容。
    支持增量刷新：只重新加载 should_refresh 返回 True 的提供者。
    """

    def __init__(self) -> None:
        self._providers: list[ContextProvider] = []
        self._cache: dict[str, str] = {}

    def register(self, provider: ContextProvider) -> None:
        if not isinstance(provider, ContextProvider):
            raise TypeError(f"Expected ContextProvider, got {type(provider).__name__}")
        if provider.name in self._cache:
            raise ValueError(f"Provider '{provider.name}' already registered")
        self._providers.append(provider)

    def unregister(self, name: str) -> None:
        self._providers = [p for p in self._providers if p.name != name]
        self._cache.pop(name, None)

    async def refresh(self) -> None:
        for provider in self._providers:
            if await provider.should_refresh():
                self._cache.pop(provider.name, None)

    async def render(self) -> str:
        sections: list[str] = []
        for provider in self._providers:
            if provider.name not in self._cache:
                content = await provider.get_content()
                self._cache[provider.name] = content
            cached = self._cache[provider.name]
            if cached:
                sections.append(cached)
        return "\n\n".join(sections)

    def clear_cache(self) -> None:
        self._cache.clear()

    @property
    def providers(self) -> list[ContextProvider]:
        return list(self._providers)

    @property
    def active_names(self) -> list[str]:
        return [p.name for p in self._providers]
