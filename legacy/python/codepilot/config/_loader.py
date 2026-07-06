"""配置加载逻辑。

实现三级配置覆盖：命令行参数 > 环境变量 > YAML 配置文件 > 默认值。
"""

from __future__ import annotations

import argparse
import os
from typing import Any

import structlog

from codepilot.config._env_loader import load_env_file_into_os_environ
from codepilot.config._models import Config, ProviderConfig
from codepilot.config._overrides import apply_cli_args, apply_codepilot_api_key, resolve_workspace_root
from codepilot.config._yaml_loader import load_yaml_config_from_paths
from codepilot_foundation.exceptions import ConfigError

logger = structlog.get_logger(__name__)


def _is_env_var_set(field_path: list[str]) -> bool:
    """检查给定字段路径对应的环境变量是否已设置。"""
    env_var = "CODEPILOT_" + "__".join(p.upper() for p in field_path)
    return env_var in os.environ


def _merge_yaml_dict(
    base: dict[str, Any], yaml_data: dict[str, Any], path: list[str]
) -> None:
    """递归合并 YAML 数据到 base 字典，跳过环境变量已覆盖的字段。"""
    for key, value in yaml_data.items():
        current_path = path + [key]
        if _is_env_var_set(current_path):
            continue
        if key == "api_key" and "CODEPILOT_API_KEY" in os.environ:
            continue
        if isinstance(value, dict) and key in base and isinstance(base[key], dict):
            _merge_yaml_dict(base[key], value, current_path)
        else:
            base[key] = value


def _merge_yaml_into_config(config: Config, yaml_data: dict[str, Any]) -> Config:
    """将 YAML 数据合并到配置中，跳过环境变量已覆盖的字段。"""
    if not yaml_data:
        return config

    updates: dict[str, Any] = {}

    if "provider" in yaml_data and not _is_env_var_set(["provider"]):
        updates["provider"] = yaml_data["provider"]

    section_names = ["security", "context", "ui", "git", "hooks", "repomap"]
    for section_name in section_names:
        if section_name not in yaml_data:
            continue
        section_yaml = yaml_data[section_name]
        if not isinstance(section_yaml, dict):
            continue
        section_config = getattr(config, section_name)
        section_dict = section_config.model_dump()
        _merge_yaml_dict(section_dict, section_yaml, [section_name])
        section_type = type(section_config)
        new_section = section_type.model_validate(section_dict)
        updates[section_name] = new_section

    if "providers" in yaml_data and isinstance(yaml_data["providers"], dict):
        providers_yaml = yaml_data["providers"]
        providers_updates: dict[str, ProviderConfig] = {}
        for prov_name, prov_data in providers_yaml.items():
            if not isinstance(prov_data, dict):
                continue
            if prov_name in config.providers:
                existing = config.providers[prov_name]
                prov_dict = existing.model_dump()
                _merge_yaml_dict(prov_dict, prov_data, ["providers", prov_name])
                providers_updates[prov_name] = ProviderConfig.model_validate(prov_dict)
            else:
                _merge_yaml_dict({}, prov_data, ["providers", prov_name])
                providers_updates[prov_name] = ProviderConfig.model_validate(prov_data)
        if providers_updates:
            merged_providers = dict(config.providers)
            merged_providers.update(providers_updates)
            updates["providers"] = merged_providers

    return config.model_copy(update=updates)


def load_config(
    args: argparse.Namespace | None = None,
    config_path: str | None = None,
) -> Config:
    """加载并合并配置。

    优先级从高到低：
      1. 命令行参数
      2. 环境变量
      3. YAML 配置文件
      4. 程序内置默认值
    """
    logger.debug("开始加载配置")

    load_env_file_into_os_environ()

    yaml_data = load_yaml_config_from_paths(config_path)
    if yaml_data:
        logger.debug("已加载 YAML 配置")

    config = Config()
    config = _merge_yaml_into_config(config, yaml_data)
    config = apply_codepilot_api_key(config)

    if args is not None:
        config = apply_cli_args(config, args)

    config = resolve_workspace_root(config)

    if config.provider not in config.providers:
        raise ConfigError(
            f"无效的 provider: {config.provider}，"
            f"可选值: {', '.join(config.providers.keys())}"
        )

    validate_config(config)

    logger.debug("配置加载完成", provider=config.provider)
    return config


def validate_config(config: Config) -> None:
    """fail-fast 验证配置。"""
    provider = config.provider

    if provider not in config.providers:
        raise ConfigError(f"未知的 provider: {provider}")

    api_key = config.providers[provider].api_key.get_secret_value()
    if not api_key:
        raise ConfigError(
            f"Provider '{provider}' 缺少 API Key，"
            f"请设置 CODEPILOT_API_KEY 环境变量或在配置文件中配置"
        )
