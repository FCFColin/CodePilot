"""Plugin 清单与能力定义。

定义 PluginManifest（插件元信息）和 PluginCapabilities（插件能力声明）。
支持 provider_ids/model_ids 定向匹配。

参考 cline 的 PluginManifest（capabilities/providerIds/modelIds）+ 定向匹配。
"""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field


class PluginCapabilities(BaseModel):
    """插件能力声明。

    声明插件可以处理哪些 hook 事件。
    """

    pre_tool_use: bool = Field(default=False, description="工具调用前 hook")
    post_tool_use: bool = Field(default=False, description="工具调用后 hook")
    pre_compact: bool = Field(default=False, description="压缩前 hook")
    post_compact: bool = Field(default=False, description="压缩后 hook")
    session_start: bool = Field(default=False, description="会话开始 hook")
    session_end: bool = Field(default=False, description="会话结束 hook")
    transform_messages: bool = Field(default=False, description="消息转换 hook")
    transform_tools: bool = Field(default=False, description="工具定义转换 hook")
    transform_system_prompt: bool = Field(default=False, description="系统提示转换 hook")


class PluginManifest(BaseModel):
    """插件清单。

    参考 cline 的 PluginManifest：
    - name: 插件名称（唯一标识符）
    - version: 插件版本
    - capabilities: 插件能力声明
    - provider_ids: 定向匹配的 provider ID 列表（空=全部匹配）
    - model_ids: 定向匹配的模型 ID 列表（空=全部匹配）
    - entry_point: 插件入口（Python 模块路径或文件路径）
    """

    name: str = Field(description="插件名称（唯一标识符）")
    version: str = Field(default="0.1.0", description="插件版本")
    description: str = Field(default="", description="插件描述")
    capabilities: PluginCapabilities = Field(default_factory=PluginCapabilities)
    provider_ids: list[str] = Field(
        default_factory=list,
        description="定向匹配的 provider ID 列表。空列表表示匹配全部 provider。",
    )
    model_ids: list[str] = Field(
        default_factory=list,
        description="定向匹配的模型 ID 列表。空列表表示匹配全部模型。",
    )
    entry_point: str = Field(default="", description="插件入口（Python 模块路径）")
    import_timeout_ms: int = Field(default=5000, description="导入超时（毫秒）")
    hook_timeout_ms: int = Field(default=3000, description="hook 执行超时（毫秒）")

    model_config = {"extra": "allow"}


__all__ = ["PluginCapabilities", "PluginManifest"]
