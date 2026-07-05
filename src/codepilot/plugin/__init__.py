"""Plugin 系统（基础版）。

进程内插件加载与 hook 管理。使用 Protocol 定义类型化插件接口，
支持 provider_ids/model_ids 定向匹配和超时控制。

参考：cline 的 Plugin 沙箱 + 定向匹配、opencode 的 Plugin Host + transform API。
不采用 cline 的 SubprocessSandbox（子进程隔离），Python 进程内更轻量。
"""

from __future__ import annotations

from codepilot.plugin.host import PluginHost
from codepilot.plugin.manifest import PluginCapabilities, PluginManifest
from codepilot.plugin.registry import PluginRegistry

__all__ = [
    "PluginCapabilities",
    "PluginHost",
    "PluginManifest",
    "PluginRegistry",
]
