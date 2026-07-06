"""Provider 路由增强。

P1-11: 根据模型/提供商路由不同的消息格式和选项。
- Anthropic prompt cache 路由（自动添加 cache_control）
- 推理内容路由（支持 reasoning/thinking 内容）
- 模型能力路由（根据模型能力调整请求参数）

参考：cline 的 applyPromptCacheToLastTextPart + ApiStreamReasoningChunk + 路由系统。
不采用 cline 的 Gateway 架构，CodePilot 的 BaseProvider ABC 已足够。
"""

from __future__ import annotations

from typing import Any

import structlog

logger = structlog.get_logger(__name__)


# ============================================================================
# 推理模型检测
# ============================================================================

# 已知支持推理/思考的模型前缀
_REASONING_MODEL_PREFIXES = (
    "o1", "o3", "o4",  # OpenAI o 系列
    "deepseek-reasoner", "deepseek-r1",  # DeepSeek 推理模型
    "claude-sonnet-4", "claude-opus-4", "claude-3-7",  # Claude 推理模型
)

# 已知支持 prompt cache 的模型前缀
_PROMPT_CACHE_MODEL_PREFIXES = (
    "claude-3-5-sonnet",
    "claude-3-7",
    "claude-sonnet-4",
    "claude-opus-4",
    "gpt-4o",
    "gpt-4-turbo",
)


def is_reasoning_model(model: str) -> bool:
    """检查模型是否支持推理/思考模式。

    Args:
        model: 模型名称。

    Returns:
        True 如果模型支持推理。
    """
    model_lower = model.lower()
    return any(model_lower.startswith(p) for p in _REASONING_MODEL_PREFIXES)


def supports_prompt_cache(model: str, provider: str = "") -> bool:
    """检查模型是否支持 prompt cache。

    Args:
        model: 模型名称。
        provider: 提供商名称。

    Returns:
        True 如果模型支持 prompt cache。
    """
    if provider.lower() == "anthropic":
        return True
    model_lower = model.lower()
    return any(model_lower.startswith(p) for p in _PROMPT_CACHE_MODEL_PREFIXES)


# ============================================================================
# Anthropic Prompt Cache 路由
# ============================================================================


def apply_prompt_cache_to_last_text_part(
    messages: list[dict[str, Any]],
    provider: str = "",
    model: str = "",
) -> list[dict[str, Any]]:
    """对 Anthropic 模型自动添加 cache_control 到最后一条 user 消息。

    参考自 cline 的 applyPromptCacheToLastTextPart：
    对 Anthropic provider 的最后一条 user 消息的最后一个 text content block
    添加 cache_control: {"type": "ephemeral"}，启用 prompt cache。

    Args:
        messages: 消息列表。
        provider: 提供商名称。
        model: 模型名称。

    Returns:
        可能被修改的消息列表（深拷贝，不修改原始列表）。
    """
    if not supports_prompt_cache(model, provider):
        return messages

    # 深拷贝避免修改原始列表
    import copy
    routed = copy.deepcopy(messages)

    # 从后往前找最后一条 user 消息
    for i in range(len(routed) - 1, -1, -1):
        msg = routed[i]
        if msg.get("role") != "user":
            continue

        content = msg.get("content")
        if isinstance(content, str):
            # 字符串内容：转为 content block 格式并添加 cache_control
            routed[i]["content"] = [
                {
                    "type": "text",
                    "text": content,
                    "cache_control": {"type": "ephemeral"},
                }
            ]
        elif isinstance(content, list) and content:
            # 列表内容：在最后一个 text block 上添加 cache_control
            for j in range(len(content) - 1, -1, -1):
                block = content[j]
                if isinstance(block, dict) and block.get("type") == "text":
                    if "cache_control" not in block:
                        block["cache_control"] = {"type": "ephemeral"}
                    break
        break

    logger.debug("Prompt cache 已应用", model=model, provider=provider)
    return routed


# ============================================================================
# 推理内容路由
# ============================================================================


class ReasoningChunk:
    """推理内容流式块（参考 cline 的 ApiStreamReasoningChunk）。

    包含推理文本、思考详情、签名和加密数据。
    """

    def __init__(
        self,
        reasoning: str = "",
        details: str = "",
        signature: str = "",
        redacted_data: str = "",
    ) -> None:
        self.reasoning = reasoning
        self.details = details
        self.signature = signature
        self.redacted_data = redacted_data


def route_reasoning_content(
    thinking_config: dict[str, Any] | None,
    model: str,
    provider: str = "",
) -> dict[str, Any]:
    """路由推理内容配置。

    根据模型和提供商返回适当的推理配置参数。

    Args:
        thinking_config: 原始思考配置。
        model: 模型名称。
        provider: 提供商名称。

    Returns:
        路由后的推理配置字典。
    """
    if not thinking_config or not thinking_config.get("enabled"):
        return {}

    if not is_reasoning_model(model):
        logger.debug("模型不支持推理，跳过推理配置", model=model)
        return {}

    config: dict[str, Any] = {}

    # Anthropic: 使用 thinking 参数
    if provider.lower() == "anthropic" or model.startswith("claude"):
        config["thinking"] = {
            "type": "enabled",
            "budget_tokens": thinking_config.get(
                "budget_tokens", 10000
            ),
        }
    # OpenAI o 系列: 使用 reasoning_effort
    elif model.startswith(("o1", "o3", "o4")):
        effort = thinking_config.get("reasoning_effort", "high")
        config["reasoning_effort"] = effort
    # DeepSeek: 使用 reasoning 参数
    elif model.startswith(("deepseek-reasoner", "deepseek-r1")):
        config["enable_reasoning"] = True

    return config


# ============================================================================
# 统一路由入口
# ============================================================================


def route_messages(
    messages: list[dict[str, Any]],
    provider: str = "",
    model: str = "",
    thinking_config: dict[str, Any] | None = None,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """统一消息路由入口。

    根据提供商和模型应用适当的消息格式转换和参数路由。

    Args:
        messages: 原始消息列表。
        provider: 提供商名称。
        model: 模型名称。
        thinking_config: 思考/推理配置。

    Returns:
        (routed_messages, extra_params) 元组。
        - routed_messages: 路由后的消息列表。
        - extra_params: 需要传递给 provider 的额外参数。
    """
    # 1. Prompt cache 路由
    routed = apply_prompt_cache_to_last_text_part(messages, provider, model)

    # 2. 推理内容路由
    extra_params = route_reasoning_content(thinking_config, model, provider)

    if extra_params:
        logger.info(
            "Provider 路由已应用",
            provider=provider,
            model=model,
            params=list(extra_params.keys()),
            prompt_cache=supports_prompt_cache(model, provider),
        )

    return routed, extra_params


__all__ = [
    "ReasoningChunk",
    "apply_prompt_cache_to_last_text_part",
    "is_reasoning_model",
    "route_messages",
    "route_reasoning_content",
    "supports_prompt_cache",
]
