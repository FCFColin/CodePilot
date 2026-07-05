"""模型目录与注册表。

提供 ModelInfo 模型定义和 ModelRegistry 注册表，
替代 cost/tracker.py 中的 PRICE_TABLE 硬编码。

参考：cline 的模型目录分层（generated/live/recommended/aliases）。
"""

from __future__ import annotations

from codepilot.models.registry import (
    ModelCapabilities,
    ModelInfo,
    ModelPricing,
    ModelRegistry,
    get_default_registry,
)

__all__ = [
    "ModelCapabilities",
    "ModelInfo",
    "ModelPricing",
    "ModelRegistry",
    "get_default_registry",
]
