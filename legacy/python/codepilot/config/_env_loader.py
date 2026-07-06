"""环境变量配置加载。"""

from __future__ import annotations

import os

import structlog

from codepilot.config._models import Config

logger = structlog.get_logger(__name__)


def load_env_file_into_os_environ() -> None:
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
