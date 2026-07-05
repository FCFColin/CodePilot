"""模型注册表 ModelRegistry。

管理模型元信息（定价、能力、上下文窗口等），替代 PRICE_TABLE 硬编码。
支持从本地 YAML 文件加载和运行时动态注册。

参考：cline 的模型目录分层（catalog.generated + catalog.live + catalog.recommended + aliases）。
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

import structlog
from pydantic import BaseModel, Field

logger = structlog.get_logger(__name__)


# ============================================================================
# Pydantic 模型定义
# ============================================================================


class ModelPricing(BaseModel):
    """模型定价信息（$/1M tokens）。"""

    input: float = Field(default=0.0, description="输入 token 价格（$/1M tokens）")
    output: float = Field(default=0.0, description="输出 token 价格（$/1M tokens）")
    cache_read: float = Field(default=0.0, description="缓存读取价格（$/1M tokens）")
    cache_write: float = Field(default=0.0, description="缓存写入价格（$/1M tokens）")


class ModelCapabilities(BaseModel):
    """模型能力描述。"""

    tool_call: bool = Field(default=True, description="是否支持工具调用")
    vision: bool = Field(default=False, description="是否支持视觉输入")
    reasoning: bool = Field(default=False, description="是否支持推理/思考模式")
    streaming: bool = Field(default=True, description="是否支持流式输出")
    prompt_cache: bool = Field(default=False, description="是否支持 prompt cache")


class ModelInfo(BaseModel):
    """模型元信息。

    参考 cline 的 GatewayModelDefinition：
    id / name / providerId / capabilities / pricing。
    """

    name: str = Field(description="模型标识符（如 claude-sonnet-4-20250514）")
    display_name: str = Field(default="", description="人类可读名称")
    provider: str = Field(default="", description="提供商（anthropic/openai/deepseek 等）")
    context_window: int = Field(default=128000, description="最大上下文窗口（tokens）")
    max_output_tokens: int = Field(default=8192, description="最大输出 tokens")
    pricing: ModelPricing = Field(default_factory=ModelPricing)
    capabilities: ModelCapabilities = Field(default_factory=ModelCapabilities)
    aliases: list[str] = Field(default_factory=list, description="模型别名列表")

    @property
    def price_per_million(self) -> dict[str, float]:
        """向后兼容：返回 PRICE_TABLE 格式的定价。"""
        return {
            "input": self.pricing.input,
            "output": self.pricing.output,
        }


# ============================================================================
# ModelRegistry 注册表
# ============================================================================


# 默认价格（未知模型使用，保守估计）
_DEFAULT_PRICING = ModelPricing(input=0.50, output=2.00)

# 内置模型目录（从 PRICE_TABLE 迁移 + 扩展）
_BUILTIN_MODELS: list[dict[str, Any]] = [
    {
        "name": "deepseek-chat",
        "display_name": "DeepSeek Chat",
        "provider": "deepseek",
        "context_window": 65536,
        "max_output_tokens": 8192,
        "pricing": {"input": 0.27, "output": 1.10},
        "capabilities": {"tool_call": True, "reasoning": False},
        "aliases": ["deepseek-v3"],
    },
    {
        "name": "deepseek-reasoner",
        "display_name": "DeepSeek Reasoner (R1)",
        "provider": "deepseek",
        "context_window": 65536,
        "max_output_tokens": 8192,
        "pricing": {"input": 0.55, "output": 2.19},
        "capabilities": {"tool_call": True, "reasoning": True},
        "aliases": ["deepseek-r1"],
    },
    {
        "name": "astron-code-latest",
        "display_name": "Astron Code (Latest)",
        "provider": "xunfei",
        "context_window": 128000,
        "max_output_tokens": 8192,
        "pricing": {"input": 0.50, "output": 2.00},
        "capabilities": {"tool_call": True, "reasoning": False},
    },
    {
        "name": "sensenova-6.7-flash-lite",
        "display_name": "SenseNova 6.7 Flash Lite",
        "provider": "sensenova",
        "context_window": 128000,
        "max_output_tokens": 8192,
        "pricing": {"input": 0.10, "output": 0.40},
        "capabilities": {"tool_call": True, "reasoning": False},
    },
    {
        "name": "claude-sonnet-4-20250514",
        "display_name": "Claude Sonnet 4",
        "provider": "anthropic",
        "context_window": 200000,
        "max_output_tokens": 16384,
        "pricing": {"input": 3.0, "output": 15.0, "cache_read": 0.30, "cache_write": 3.75},
        "capabilities": {"tool_call": True, "vision": True, "reasoning": True, "prompt_cache": True},
        "aliases": ["claude-sonnet-4", "sonnet-4"],
    },
    {
        "name": "claude-opus-4-20250514",
        "display_name": "Claude Opus 4",
        "provider": "anthropic",
        "context_window": 200000,
        "max_output_tokens": 16384,
        "pricing": {"input": 15.0, "output": 75.0, "cache_read": 1.50, "cache_write": 18.75},
        "capabilities": {"tool_call": True, "vision": True, "reasoning": True, "prompt_cache": True},
        "aliases": ["claude-opus-4", "opus-4"],
    },
    {
        "name": "claude-3-5-sonnet-20241022",
        "display_name": "Claude 3.5 Sonnet",
        "provider": "anthropic",
        "context_window": 200000,
        "max_output_tokens": 8192,
        "pricing": {"input": 3.0, "output": 15.0, "cache_read": 0.30, "cache_write": 3.75},
        "capabilities": {"tool_call": True, "vision": True, "reasoning": False, "prompt_cache": True},
        "aliases": ["claude-3-5-sonnet", "claude-3.5-sonnet"],
    },
    {
        "name": "gpt-4o",
        "display_name": "GPT-4o",
        "provider": "openai",
        "context_window": 128000,
        "max_output_tokens": 16384,
        "pricing": {"input": 2.50, "output": 10.0, "cache_read": 1.25},
        "capabilities": {"tool_call": True, "vision": True, "reasoning": False, "prompt_cache": True},
    },
    {
        "name": "gpt-4o-mini",
        "display_name": "GPT-4o Mini",
        "provider": "openai",
        "context_window": 128000,
        "max_output_tokens": 16384,
        "pricing": {"input": 0.15, "output": 0.60, "cache_read": 0.075},
        "capabilities": {"tool_call": True, "vision": True, "reasoning": False, "prompt_cache": True},
    },
    {
        "name": "gpt-4-turbo",
        "display_name": "GPT-4 Turbo",
        "provider": "openai",
        "context_window": 128000,
        "max_output_tokens": 4096,
        "pricing": {"input": 10.0, "output": 30.0},
        "capabilities": {"tool_call": True, "vision": True, "reasoning": False},
    },
    {
        "name": "o1",
        "display_name": "OpenAI o1",
        "provider": "openai",
        "context_window": 200000,
        "max_output_tokens": 100000,
        "pricing": {"input": 15.0, "output": 60.0},
        "capabilities": {"tool_call": True, "vision": True, "reasoning": True},
    },
    {
        "name": "o1-mini",
        "display_name": "OpenAI o1 Mini",
        "provider": "openai",
        "context_window": 128000,
        "max_output_tokens": 65536,
        "pricing": {"input": 3.0, "output": 12.0},
        "capabilities": {"tool_call": True, "reasoning": True},
    },
]


class ModelRegistry:
    """模型注册表。

    管理模型元信息，支持名称查找、别名解析和运行时注册。
    从本地 YAML 文件加载模型目录，也可运行时动态注册。

    参考 cline 的模型目录分层：
    - catalog.generated: 内置模型（_BUILTIN_MODELS）
    - catalog.live: 用户自定义模型（从 YAML 加载）
    - aliases: 模型别名映射
    """

    def __init__(self) -> None:
        self._models: dict[str, ModelInfo] = {}
        self._aliases: dict[str, str] = {}  # alias → canonical name

    def register(self, model: ModelInfo) -> None:
        """注册模型。同名模型会被覆盖。

        Args:
            model: 模型元信息。
        """
        self._models[model.name] = model
        for alias in model.aliases:
            self._aliases[alias] = model.name
        logger.debug("模型已注册", name=model.name, aliases=model.aliases)

    def get_model(self, name: str) -> ModelInfo | None:
        """按名称或别名获取模型信息。

        Args:
            name: 模型名称或别名。

        Returns:
            ModelInfo 或 None（未找到时）。
        """
        # 先查别名
        canonical = self._aliases.get(name, name)
        return self._models.get(canonical)

    def get_pricing(self, model_name: str) -> ModelPricing:
        """获取模型定价。未找到时返回默认定价。

        Args:
            model_name: 模型名称或别名。

        Returns:
            ModelPricing 定价信息。
        """
        model = self.get_model(model_name)
        if model is not None:
            return model.pricing
        logger.debug("模型未在注册表中找到，使用默认定价", model=model_name)
        return _DEFAULT_PRICING

    def list_models(self) -> list[ModelInfo]:
        """列出所有已注册模型。"""
        return list(self._models.values())

    def list_by_provider(self, provider: str) -> list[ModelInfo]:
        """按提供商过滤模型。"""
        return [m for m in self._models.values() if m.provider == provider]

    def resolve_alias(self, name: str) -> str:
        """解析别名，返回规范名称。"""
        return self._aliases.get(name, name)

    def load_from_yaml(self, yaml_path: str | Path) -> None:
        """从 YAML 文件加载模型目录。

        YAML 格式：
        ```yaml
        models:
          - name: custom-model
            display_name: Custom Model
            provider: custom
            context_window: 128000
            pricing:
              input: 1.0
              output: 5.0
        ```

        Args:
            yaml_path: YAML 文件路径。
        """
        try:
            import yaml
        except ImportError:
            logger.warning("PyYAML 未安装，无法加载 YAML 模型目录")
            return

        path = Path(yaml_path)
        if not path.is_file():
            logger.debug("YAML 模型目录文件不存在", path=str(path))
            return

        try:
            data = yaml.safe_load(path.read_text(encoding="utf-8"))
        except Exception as e:
            logger.warning("加载 YAML 模型目录失败", path=str(path), error=str(e))
            return

        if not data or "models" not in data:
            return

        for item in data["models"]:
            try:
                model = ModelInfo(**item)
                self.register(model)
            except Exception as e:
                logger.warning("解析模型定义失败", item=item, error=str(e))
        logger.info("YAML 模型目录已加载", path=str(path), count=len(data["models"]))

    def load_builtin(self) -> None:
        """加载内置模型目录。"""
        for item in _BUILTIN_MODELS:
            try:
                model = ModelInfo(**item)
                self.register(model)
            except Exception as e:
                logger.warning("解析内置模型失败", item=item, error=str(e))


# ============================================================================
# 默认注册表单例
# ============================================================================

_default_registry: ModelRegistry | None = None


def get_default_registry() -> ModelRegistry:
    """获取默认模型注册表单例。

    首次调用时加载内置模型目录，并尝试从
    ~/.codepilot/models.yaml 和 .codepilot/models.yaml 加载用户自定义模型。
    """
    global _default_registry
    if _default_registry is not None:
        return _default_registry

    _default_registry = ModelRegistry()
    _default_registry.load_builtin()

    # 尝试加载用户自定义模型目录
    # 1. 项目级 .codepilot/models.yaml
    project_yaml = Path(".codepilot/models.yaml")
    if project_yaml.is_file():
        _default_registry.load_from_yaml(project_yaml)

    # 2. 用户级 ~/.codepilot/models.yaml
    user_yaml = Path.home() / ".codepilot" / "models.yaml"
    if user_yaml.is_file():
        _default_registry.load_from_yaml(user_yaml)

    logger.info(
        "默认模型注册表已初始化",
        model_count=len(_default_registry._models),
    )
    return _default_registry


def set_default_registry(registry: ModelRegistry) -> None:
    """设置默认注册表（用于测试）。"""
    global _default_registry
    _default_registry = registry


__all__ = [
    "ModelCapabilities",
    "ModelInfo",
    "ModelPricing",
    "ModelRegistry",
    "get_default_registry",
    "set_default_registry",
]
