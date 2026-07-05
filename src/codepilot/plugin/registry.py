"""Plugin 注册表。

管理插件的注册、查找和定向匹配。
支持从 entry_points 和本地目录加载插件。

参考 cline 的 Plugin 沙箱 + 定向匹配、opencode 的 Plugin Host。
使用进程内加载（非子进程沙箱），因为 CodePilot 是单用户本地 CLI。
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import structlog
import yaml
from pydantic import BaseModel

from codepilot.plugin.manifest import PluginCapabilities, PluginManifest

logger = structlog.get_logger(__name__)


class PluginInstance:
    """已加载的插件实例。"""

    def __init__(self, manifest: PluginManifest, module: Any | None = None) -> None:
        self.manifest = manifest
        self.module = module
        self._loaded = False

    @property
    def name(self) -> str:
        return self.manifest.name

    @property
    def is_loaded(self) -> bool:
        return self._loaded

    def load(self) -> Any | None:
        """加载插件模块。"""
        if self._loaded:
            return self.module
        if not self.manifest.entry_point:
            return None
        try:
            import importlib

            self.module = importlib.import_module(self.manifest.entry_point)
            self._loaded = True
            logger.info("插件已加载", name=self.name, entry_point=self.manifest.entry_point)
            return self.module
        except Exception as e:
            logger.warning("插件加载失败", name=self.name, error=str(e))
            return None


class PluginRegistry:
    """插件注册表。

    管理插件的注册、查找和定向匹配。

    使用方式：
    ```python
    registry = PluginRegistry()
    registry.register(PluginManifest(name="my-plugin", ...))
    # 按能力查找
    plugins = registry.find_by_capability("pre_tool_use")
    # 按 provider/model 定向匹配
    plugins = registry.find_matching(provider="anthropic", model="claude-sonnet-4")
    ```
    """

    def __init__(self) -> None:
        self._plugins: dict[str, PluginInstance] = {}

    def register(self, manifest: PluginManifest) -> None:
        """注册插件。"""
        instance = PluginInstance(manifest)
        self._plugins[manifest.name] = instance
        logger.debug("插件已注册", name=manifest.name, version=manifest.version)

    def unregister(self, name: str) -> bool:
        """取消注册插件。"""
        if name in self._plugins:
            del self._plugins[name]
            logger.info("插件已取消注册", name=name)
            return True
        return False

    def get(self, name: str) -> PluginInstance | None:
        """按名获取插件。"""
        return self._plugins.get(name)

    def list_plugins(self) -> list[PluginInstance]:
        """列出所有已注册插件。"""
        return list(self._plugins.values())

    def find_by_capability(self, capability: str) -> list[PluginInstance]:
        """按能力查找插件。

        Args:
            capability: 能力名称（如 "pre_tool_use", "post_compact"）。

        Returns:
            声明了该能力的插件列表。
        """
        cap_attr = capability
        results: list[PluginInstance] = []
        for instance in self._plugins.values():
            if getattr(instance.manifest.capabilities, cap_attr, False):
                results.append(instance)
        return results

    def find_matching(
        self,
        provider: str | None = None,
        model: str | None = None,
    ) -> list[PluginInstance]:
        """按 provider/model 定向匹配查找插件。

        Args:
            provider: provider ID（如 "anthropic"）。None 表示不限制。
            model: 模型 ID（如 "claude-sonnet-4-20250514"）。None 表示不限制。

        Returns:
            匹配的插件列表。provider_ids/model_ids 为空时匹配全部。
        """
        results: list[PluginInstance] = []
        for instance in self._plugins.values():
            manifest = instance.manifest
            # provider_ids 为空表示匹配全部
            if manifest.provider_ids and provider is not None:
                if provider not in manifest.provider_ids:
                    continue
            # model_ids 为空表示匹配全部
            if manifest.model_ids and model is not None:
                if model not in manifest.model_ids:
                    continue
            results.append(instance)
        return results

    def load_from_entry_points(self) -> int:
        """从 Python entry_points 加载插件。

        查找 codepilot.plugins entry point group 中的插件清单。

        Returns:
            加载的插件数量。
        """
        try:
            from importlib.metadata import entry_points

            eps = entry_points(group="codepilot.plugins")
            count = 0
            for ep in eps:
                try:
                    manifest_data = ep.load()
                    if isinstance(manifest_data, dict):
                        manifest = PluginManifest(**manifest_data)
                    elif isinstance(manifest_data, PluginManifest):
                        manifest = manifest_data
                    else:
                        logger.warning(
                            "插件 entry_point 返回了无效类型",
                            name=ep.name,
                            type=type(manifest_data).__name__,
                        )
                        continue
                    if not manifest.entry_point:
                        manifest.entry_point = ep.value
                    self.register(manifest)
                    count += 1
                except Exception as e:
                    logger.warning("加载插件 entry_point 失败", name=ep.name, error=str(e))
            return count
        except Exception as e:
            logger.debug("entry_points 加载失败", error=str(e))
            return 0

    def load_from_directory(self, directory: str | Path) -> int:
        """从目录加载插件清单。

        查找目录中的 plugin.yaml 文件并注册插件。

        Args:
            directory: 要扫描的目录路径。

        Returns:
            加载的插件数量。
        """
        dir_path = Path(directory).expanduser()
        if not dir_path.is_dir():
            return 0

        count = 0
        for yaml_file in sorted(dir_path.glob("**/plugin.yaml")):
            try:
                data = yaml.safe_load(yaml_file.read_text(encoding="utf-8"))
                if not isinstance(data, dict):
                    continue
                manifest = PluginManifest(**data)
                self.register(manifest)
                count += 1
            except Exception as e:
                logger.warning("加载插件清单失败", file=str(yaml_file), error=str(e))

        if count > 0:
            logger.info("插件目录扫描完成", directory=str(dir_path), count=count)
        return count


__all__ = ["PluginInstance", "PluginRegistry"]
