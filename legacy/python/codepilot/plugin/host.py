"""Plugin Host — 插件生命周期管理与 hook 执行。

管理插件的加载、初始化和 hook 执行。
支持超时控制和定向匹配。

参考：cline 的 Plugin 沙箱超时控制、opencode 的 Plugin Host + transform API。
不采用子进程隔离，使用进程内加载（单用户本地 CLI 无需隔离）。
"""

from __future__ import annotations

import asyncio
from typing import Any

import structlog

from codepilot.plugin.manifest import PluginManifest
from codepilot.plugin.registry import PluginInstance, PluginRegistry

logger = structlog.get_logger(__name__)


class PluginHost:
    """插件宿主。

    管理插件的加载、初始化和 hook 执行。

    使用方式：
    ```python
    host = PluginHost(registry)
    host.initialize(provider="anthropic", model="claude-sonnet-4")
    # 执行 hook
    results = await host.execute_hook("pre_tool_use", {"tool_name": "write_file"})
    # 执行 transform
    messages = host.transform_messages(messages, provider, model)
    ```
    """

    def __init__(
        self,
        registry: PluginRegistry | None = None,
    ) -> None:
        self._registry = registry or PluginRegistry()
        self._initialized: set[str] = set()
        self._current_provider: str | None = None
        self._current_model: str | None = None

    @property
    def registry(self) -> PluginRegistry:
        return self._registry

    def initialize(
        self,
        provider: str | None = None,
        model: str | None = None,
    ) -> None:
        """初始化插件宿主，加载并匹配插件。

        Args:
            provider: 当前 provider ID。
            model: 当前模型 ID。
        """
        self._current_provider = provider
        self._current_model = model

        # 加载 entry_points
        self._registry.load_from_entry_points()

        # 加载用户级和项目级插件
        from pathlib import Path

        self._registry.load_from_directory(
            Path.home() / ".codepilot" / "plugins"
        )
        self._registry.load_from_directory(".codepilot/plugins")

        # 初始化匹配的插件
        matching = self._registry.find_matching(provider=provider, model=model)
        for instance in matching:
            if instance.name not in self._initialized:
                instance.load()
                # 调用插件的 setup（如果存在）
                if instance.module and hasattr(instance.module, "setup"):
                    try:
                        result = instance.module.setup()
                        logger.info("插件 setup 完成", name=instance.name)
                    except Exception as e:
                        logger.warning("插件 setup 失败", name=instance.name, error=str(e))
                self._initialized.add(instance.name)

        logger.info(
            "Plugin Host 已初始化",
            provider=provider,
            model=model,
            matching_plugins=len(matching),
        )

    async def execute_hook(
        self,
        hook_name: str,
        context: dict[str, Any],
    ) -> list[dict[str, Any]]:
        """执行指定 hook，返回所有匹配插件的结果列表。

        Args:
            hook_name: hook 名称（如 "pre_tool_use", "post_compact"）。
            context: hook 上下文数据。

        Returns:
            插件 hook 结果列表。每个结果包含 plugin_name 和 result 字段。
        """
        # 按能力查找插件
        plugins = self._registry.find_by_capability(hook_name)
        # 按 provider/model 过滤
        plugins = [
            p for p in plugins
            if self._matches_targeting(p)
        ]

        if not plugins:
            return []

        results: list[dict[str, Any]] = []
        for instance in plugins:
            if instance.module is None:
                continue

            hook_func = getattr(instance.module, hook_name, None)
            if hook_func is None:
                continue

            timeout_ms = instance.manifest.hook_timeout_ms
            try:
                result = await asyncio.wait_for(
                    self._call_hook(hook_func, context),
                    timeout=timeout_ms / 1000,
                )
                results.append({
                    "plugin_name": instance.name,
                    "result": result,
                })
            except TimeoutError:
                logger.warning(
                    "插件 hook 超时",
                    plugin=instance.name,
                    hook=hook_name,
                    timeout_ms=timeout_ms,
                )
                results.append({
                    "plugin_name": instance.name,
                    "result": None,
                    "error": "timeout",
                })
            except Exception as e:
                logger.warning(
                    "插件 hook 执行失败",
                    plugin=instance.name,
                    hook=hook_name,
                    error=str(e),
                )
                results.append({
                    "plugin_name": instance.name,
                    "result": None,
                    "error": str(e),
                })

        return results

    def transform_messages(
        self,
        messages: list[dict[str, Any]],
        provider: str | None = None,
        model: str | None = None,
    ) -> list[dict[str, Any]]:
        """执行消息转换 hook。

        Args:
            messages: 原始消息列表。
            provider: provider ID。
            model: 模型 ID。

        Returns:
            转换后的消息列表。
        """
        plugins = self._registry.find_by_capability("transform_messages")
        prov = provider or self._current_provider
        mdl = model or self._current_model
        plugins = [p for p in plugins if self._matches_targeting(p, prov, mdl)]

        for instance in plugins:
            if instance.module is None:
                continue
            transform = getattr(instance.module, "transform_messages", None)
            if transform is None:
                continue
            try:
                messages = transform(messages)
                logger.debug("消息已转换", plugin=instance.name)
            except Exception as e:
                logger.warning("消息转换失败", plugin=instance.name, error=str(e))

        return messages

    def transform_tools(
        self,
        tools: list[dict[str, Any]],
        provider: str | None = None,
        model: str | None = None,
    ) -> list[dict[str, Any]]:
        """执行工具定义转换 hook。"""
        plugins = self._registry.find_by_capability("transform_tools")
        prov = provider or self._current_provider
        mdl = model or self._current_model
        plugins = [p for p in plugins if self._matches_targeting(p, prov, mdl)]

        for instance in plugins:
            if instance.module is None:
                continue
            transform = getattr(instance.module, "transform_tools", None)
            if transform is None:
                continue
            try:
                tools = transform(tools)
            except Exception as e:
                logger.warning("工具转换失败", plugin=instance.name, error=str(e))

        return tools

    def transform_system_prompt(
        self,
        system_prompt: str,
        provider: str | None = None,
        model: str | None = None,
    ) -> str:
        """执行系统提示转换 hook。"""
        plugins = self._registry.find_by_capability("transform_system_prompt")
        prov = provider or self._current_provider
        mdl = model or self._current_model
        plugins = [p for p in plugins if self._matches_targeting(p, prov, mdl)]

        for instance in plugins:
            if instance.module is None:
                continue
            transform = getattr(instance.module, "transform_system_prompt", None)
            if transform is None:
                continue
            try:
                system_prompt = transform(system_prompt)
            except Exception as e:
                logger.warning("系统提示转换失败", plugin=instance.name, error=str(e))

        return system_prompt

    def teardown(self) -> None:
        """清理所有已初始化插件。"""
        for name in self._initialized:
            instance = self._registry.get(name)
            if instance and instance.module and hasattr(instance.module, "teardown"):
                try:
                    instance.module.teardown()
                except Exception as e:
                    logger.warning("插件 teardown 失败", name=name, error=str(e))
        self._initialized.clear()

    def _matches_targeting(
        self,
        instance: PluginInstance,
        provider: str | None = None,
        model: str | None = None,
    ) -> bool:
        """检查插件是否匹配当前 provider/model。"""
        manifest = instance.manifest
        prov = provider or self._current_provider
        mdl = model or self._current_model

        if manifest.provider_ids and prov is not None:
            if prov not in manifest.provider_ids:
                return False
        if manifest.model_ids and mdl is not None:
            if mdl not in manifest.model_ids:
                return False
        return True

    @staticmethod
    async def _call_hook(
        hook_func: Any,
        context: dict[str, Any],
    ) -> Any:
        """调用 hook 函数，支持同步和异步。"""
        if asyncio.iscoroutinefunction(hook_func):
            return await hook_func(context)
        return hook_func(context)


__all__ = ["PluginHost"]
