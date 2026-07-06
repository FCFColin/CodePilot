"""YAML 配置加载与环境变量替换。"""

from __future__ import annotations

import os
import re
from pathlib import Path
from typing import Any, cast

import structlog
import yaml

logger = structlog.get_logger(__name__)

_ENV_VAR_PATTERN = re.compile(r"\$\{([A-Za-z_][A-Za-z0-9_]*)\}")


def _deep_merge(base: dict[str, Any], override: dict[str, Any]) -> dict[str, Any]:
    """深度合并两个字典，override 中的值覆盖 base 中的同名键。"""
    result = dict(base)
    for key, value in override.items():
        if key in result and isinstance(result[key], dict) and isinstance(value, dict):
            result[key] = _deep_merge(result[key], value)
        else:
            result[key] = value
    return result


def substitute_env_vars(value: Any) -> Any:
    """递归替换配置值中的 ${ENV_VAR} 引用。"""
    if isinstance(value, str):
        return _ENV_VAR_PATTERN.sub(lambda m: os.environ.get(m.group(1), ""), value)
    if isinstance(value, dict):
        return {k: substitute_env_vars(v) for k, v in value.items()}
    if isinstance(value, list):
        return [substitute_env_vars(item) for item in value]
    return value


def load_yaml_config(path: str) -> dict[str, Any]:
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
    return cast(dict[str, Any], substitute_env_vars(raw))


def load_yaml_config_from_paths(config_path: str | None) -> dict[str, Any]:
    merged: dict[str, Any] = {}
    user_config_path = os.path.join(os.path.expanduser("~"), ".config", "codepilot", "config.yml")
    user_data = load_yaml_config(user_config_path)
    merged = _deep_merge(merged, user_data)
    if config_path:
        local_data = load_yaml_config(config_path)
        merged = _deep_merge(merged, local_data)
    else:
        local_data = load_yaml_config(".codepilot.yml")
        merged = _deep_merge(merged, local_data)
    return merged
