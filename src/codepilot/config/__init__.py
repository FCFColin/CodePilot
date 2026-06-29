"""配置子包。

导出所有配置模型和加载函数，保持 ``from codepilot.config import ...`` 向后兼容。
配置模型按领域分文件定义，加载逻辑集中在 ``_loader`` 中。
"""

from codepilot.config._loader import load_config, validate_config
from codepilot.config._models import (
    Config,
    ContextConfig,
    GitConfig,
    HooksConfig,
    ProviderConfig,
    RepoMapConfig,
    SecurityConfig,
    ThinkingConfig,
    UIConfig,
)

__all__ = [
    "Config",
    "ProviderConfig",
    "ThinkingConfig",
    "SecurityConfig",
    "ContextConfig",
    "UIConfig",
    "GitConfig",
    "HooksConfig",
    "RepoMapConfig",
    "load_config",
    "validate_config",
]
