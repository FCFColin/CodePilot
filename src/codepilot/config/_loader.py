"""配置加载逻辑。

实现三级配置覆盖：命令行参数 > 环境变量 > YAML 配置文件 > 默认值。
支持 YAML 配置文件中的 ${ENV_VAR} 引用替换。
"""

from __future__ import annotations

import argparse
import os
import re
from pathlib import Path
from typing import Any, cast

import structlog
import yaml
from pydantic import SecretStr

from codepilot.config._models import Config, ProviderConfig
from codepilot_foundation.exceptions import ConfigError

logger = structlog.get_logger(__name__)

# 环境变量引用正则：匹配 ${VAR_NAME} 形式
_ENV_VAR_PATTERN = re.compile(r"\$\{([A-Za-z_][A-Za-z0-9_]*)\}")


def _substitute_env_vars(value: Any) -> Any:
    """递归替换配置值中的 ${ENV_VAR} 引用。

    对字符串进行环境变量替换；对字典和列表递归处理；其他类型原样返回。
    若引用的环境变量未设置，则替换为空字符串。
    """
    if isinstance(value, str):
        return _ENV_VAR_PATTERN.sub(lambda m: os.environ.get(m.group(1), ""), value)
    if isinstance(value, dict):
        return {k: _substitute_env_vars(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_substitute_env_vars(item) for item in value]
    return value


def _load_yaml_config(path: str) -> dict[str, Any]:
    """加载 YAML 配置文件并做 ${ENV_VAR} 环境变量替换。

    文件不存在时返回空字典；解析失败记录日志并返回空字典。
    """
    file_path = Path(path)
    if not file_path.is_file():
        return {}
    try:
        with file_path.open("r", encoding="utf-8") as f:
            raw = yaml.safe_load(f) or {}
    except (yaml.YAMLError, OSError) as e:
        logger.warning("加载 YAML 配置失败", path=path, error=str(e))
        return {}
    if not isinstance(raw, dict):
        logger.warning("YAML 配置根节点非字典", path=path)
        return {}
    return cast(dict[str, Any], _substitute_env_vars(raw))


def _deep_merge(base: dict[str, Any], override: dict[str, Any]) -> dict[str, Any]:
    """深度合并两个字典，override 中的值覆盖 base 中的同名键。"""
    result = dict(base)
    for key, value in override.items():
        if key in result and isinstance(result[key], dict) and isinstance(value, dict):
            result[key] = _deep_merge(result[key], value)
        else:
            result[key] = value
    return result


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


def _apply_codepilot_api_key(config: Config) -> Config:
    """应用 CODEPILOT_API_KEY 便捷环境变量。"""
    api_key = os.environ.get("CODEPILOT_API_KEY")
    if not api_key:
        return config

    provider = config.provider
    logger.debug("应用 CODEPILOT_API_KEY", provider=provider)

    if provider not in config.providers:
        return config

    new_prov = config.providers[provider].model_copy(
        update={"api_key": SecretStr(api_key)}
    )
    new_providers = dict(config.providers)
    new_providers[provider] = new_prov
    return config.model_copy(update={"providers": new_providers})


def _apply_cli_args(config: Config, args: argparse.Namespace) -> Config:
    """应用命令行参数（最高优先级）。"""
    updates: dict[str, Any] = {}

    provider = getattr(args, "provider", None)
    if provider:
        updates["provider"] = provider

    current_provider = updates.get("provider", config.provider)

    model = getattr(args, "model", None)
    if model and current_provider in config.providers:
        new_prov = config.providers[current_provider].model_copy(
            update={"model": model}
        )
        new_providers = dict(config.providers)
        new_providers[current_provider] = new_prov
        updates["providers"] = new_providers

    api_key = getattr(args, "api_key", None)
    if api_key and current_provider in config.providers:
        new_prov = config.providers[current_provider].model_copy(
            update={"api_key": SecretStr(api_key)}
        )
        new_providers = dict(config.providers)
        new_providers[current_provider] = new_prov
        updates["providers"] = new_providers

    workspace = getattr(args, "workspace", None)
    if workspace:
        new_security = config.security.model_copy(update={"workspace_root": workspace})
        updates["security"] = new_security

    no_approve = getattr(args, "no_approve", False)
    if no_approve:
        base_security = updates.get("security", config.security)
        new_security = base_security.model_copy(update={"require_approval_for": []})
        updates["security"] = new_security

    no_auto_commit = getattr(args, "no_auto_commit", False)
    if no_auto_commit:
        new_git = config.git.model_copy(update={"auto_commit": False})
        updates["git"] = new_git

    return config.model_copy(update=updates)


def _resolve_workspace_root(config: Config) -> Config:
    """将 workspace_root 解析为绝对路径。"""
    raw = config.security.workspace_root or "."
    resolved = os.path.realpath(raw)
    if resolved != config.security.workspace_root:
        new_security = config.security.model_copy(update={"workspace_root": resolved})
        return config.model_copy(update={"security": new_security})
    return config


def _load_yaml_config_from_paths(
    args: argparse.Namespace | None, config_path: str | None
) -> dict[str, Any]:
    """从多个路径加载并合并 YAML 配置。"""
    merged: dict[str, Any] = {}

    user_config_path = os.path.join(
        os.path.expanduser("~"), ".config", "codepilot", "config.yml"
    )
    user_data = _load_yaml_config(user_config_path)
    merged = _deep_merge(merged, user_data)

    if config_path:
        local_data = _load_yaml_config(config_path)
        merged = _deep_merge(merged, local_data)
    elif args is not None and getattr(args, "config", None):
        local_data = _load_yaml_config(args.config)
        merged = _deep_merge(merged, local_data)
    else:
        local_data = _load_yaml_config(".codepilot.yml")
        merged = _deep_merge(merged, local_data)

    return merged


def _load_env_file_into_os_environ() -> None:
    """加载 .codepilot.env 文件中的环境变量到 os.environ。

    pydantic-settings 的 env_file 参数读取文件但不写入 os.environ，
    导致 _apply_codepilot_api_key 等依赖 os.environ 的函数无法找到变量。
    此函数在 Config() 创建前执行，确保 env_file 中的变量对全局可见。
    """
    env_file = Config.model_config.get("env_file", ".codepilot.env")
    if not env_file or not os.path.isfile(env_file):
        return
    try:
        with open(env_file, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, value = line.split("=", 1)
                key = key.strip()
                value = value.strip()
                if key and value and key not in os.environ:
                    os.environ[key] = value
    except OSError:
        pass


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

    _load_env_file_into_os_environ()

    yaml_data = _load_yaml_config_from_paths(args, config_path)
    if yaml_data:
        logger.debug("已加载 YAML 配置")

    config = Config()
    config = _merge_yaml_into_config(config, yaml_data)
    config = _apply_codepilot_api_key(config)

    if args is not None:
        config = _apply_cli_args(config, args)

    config = _resolve_workspace_root(config)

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
