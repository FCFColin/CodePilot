"""请求构造与消息格式转换。

将通用 Message 列表转换为各 provider 原生格式，并提供工具结果和
assistant 消息的格式化函数。两个 provider 共享此文件，各自有独立的实现。
"""

from __future__ import annotations

import json
from collections.abc import Sequence
from typing import Any

from codepilot.providers.base import (
    AnthropicAssistantMessage,
    AnthropicTextBlock,
    AnthropicToolResultBlock,
    AnthropicToolResultMessage,
    AnthropicToolUseBlock,
    Message,
    OpenAIAssistantMessage,
    OpenAIToolCall,
    OpenAIToolMessage,
    ToolCall,
)

# ============================================================================
# Anthropic 请求构造
# ============================================================================


def _convert_content_block(block: Any) -> Any:
    """将内部图像内容块转换为 provider 原生格式。

    如果块是 dict 且 type 为 "image"，按 Anthropic 图像格式转换。
    其他类型直接返回。
    """
    if isinstance(block, dict) and block.get("type") == "image":
        return {
            "type": "image",
            "source": {
                "type": "base64",
                "media_type": block.get("media_type", "image/png"),
                "data": block.get("data", ""),
            },
        }
    return block


def _convert_content_anthropic(content: Any) -> Any:
    """递归转换消息内容中的图像块为 Anthropic 原生格式。

    - 字符串直接返回
    - 列表中的 dict 块：图像块转换为 Anthropic image source 格式
    """
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return [_convert_content_block(block) for block in content]
    return content


def convert_messages_anthropic(
    messages: Sequence[Message | dict[str, Any]],
) -> list[dict[str, Any]]:
    """将 Message 列表转换为 Anthropic 消息格式。

    - str content → {"role", "content"} 格式
    - list content → 透传（Anthropic content blocks，含 thinking blocks），
      图像块自动转换为 Anthropic 原生 image source 格式
    - 原始 dict → 透传（如 format_tool_result 的输出）
    - 嵌套 dict content（含 role 键）→ 提取内部 dict
      （format 方法输出存为 content 时的还原）

    注意：assistant 消息中的 thinking blocks 必须被原样保留传回 API
    （Anthropic 要求），因此 list content 直接透传不做过滤。
    """
    result: list[dict[str, Any]] = []
    for msg in messages:
        if isinstance(msg, dict):
            # 已是 provider-native 格式（如工具结果），检查是否需要解嵌套
            content = msg.get("content")
            if isinstance(content, dict) and "role" in content:
                # content 是完整的消息 dict（来自 format 方法）
                result.append(content)
            else:
                result.append(msg)
        elif isinstance(msg.content, dict) and "role" in msg.content:
            # content 是完整的消息 dict（来自 format 方法）
            result.append(msg.content)
        else:
            # 转换图像块，保留其他类型
            converted_content = _convert_content_anthropic(msg.content)
            result.append({"role": msg.role, "content": converted_content})
    return result


def format_tool_result_anthropic(
    role: str,
    tool_call_id: str,
    content: str,
) -> AnthropicToolResultMessage:
    """将工具结果格式化为 Anthropic 的 tool_result 消息格式。

    Args:
        role: 消息角色（Anthropic 工具结果为 "user"）。
        tool_call_id: 对应的工具调用 ID（Anthropic 中为 tool_use_id）。
        content: 工具执行结果文本。

    Returns:
        Anthropic 格式的 tool_result 消息（TypedDict）：
        {"role": "user", "content": [{"type": "tool_result",
         "tool_use_id": "...", "content": "...", "is_error": bool?}]}
    """
    block: AnthropicToolResultBlock = {
        "type": "tool_result",
        "tool_use_id": tool_call_id,
        "content": content,
    }
    if content.startswith("Error"):
        block["is_error"] = True
    return {
        "role": role,
        "content": [block],
    }


def format_assistant_message_anthropic(
    text: str,
    tool_calls: list[ToolCall],
) -> AnthropicAssistantMessage:
    """将 assistant 文本与工具调用格式化为 Anthropic assistant 消息。

    Args:
        text: assistant 文本内容（可能为空字符串）。
        tool_calls: ToolCall 列表（可能为空）。

    Returns:
        Anthropic 格式的 assistant 消息（TypedDict）：
        {"role": "assistant", "content": [
            {"type": "text", "text": text}?,  # text 非空时
            {"type": "tool_use", "id", "name", "input": dict}*
        ]}
    """
    content: list[AnthropicTextBlock | AnthropicToolUseBlock] = []
    if text:
        text_block: AnthropicTextBlock = {"type": "text", "text": text}
        content.append(text_block)
    for tc in tool_calls:
        tool_block: AnthropicToolUseBlock = {
            "type": "tool_use",
            "id": tc.id,
            "name": tc.name,
            "input": tc.arguments,
        }
        content.append(tool_block)
    return {"role": "assistant", "content": content}


# ============================================================================
# OpenAI 兼容 请求构造
# ============================================================================


def _convert_content_block_openai(block: Any) -> Any:
    """将内部图像内容块转换为 OpenAI 原生格式。

    如果块是 dict 且 type 为 "image"，按 OpenAI image_url 格式转换。
    """
    if isinstance(block, dict) and block.get("type") == "image":
        return {
            "type": "image_url",
            "image_url": {
                "url": f"data:{block.get('media_type', 'image/png')};base64,{block.get('data', '')}",
            },
        }
    return block


def _convert_content_openai(content: Any) -> Any:
    """递归转换消息内容中的图像块为 OpenAI 原生格式。"""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return [_convert_content_block_openai(block) for block in content]
    return content


def convert_messages_openai(
    messages: Sequence[Message | dict[str, Any]],
) -> list[dict[str, Any]]:
    """将 Message 列表转换为 OpenAI 消息格式。

    - str content → 标准 {"role", "content"} 格式
    - list content → 透传，图像块自动转换为 OpenAI image_url 格式
    - 原始 dict → 透传（如 format_tool_result 的输出）
    - 嵌套 dict content（含 role 键）→ 提取内部 dict
      （format 方法输出存为 content 时的还原）
    """
    result: list[dict[str, Any]] = []
    for msg in messages:
        if isinstance(msg, dict):
            # 已是 provider-native 格式（如工具结果），检查是否需要解嵌套
            content = msg.get("content")
            if isinstance(content, dict) and "role" in content:
                # content 是完整的消息 dict（来自 format 方法）
                result.append(content)
            else:
                result.append(msg)
        elif isinstance(msg.content, dict) and "role" in msg.content:
            # content 是完整的消息 dict（来自 format 方法）
            result.append(msg.content)
        elif isinstance(msg.content, list | dict):
            converted = _convert_content_openai(msg.content)
            result.append({"role": msg.role, "content": converted})
        else:
            result.append({"role": msg.role, "content": str(msg.content)})
    return result


def format_tool_result_openai(
    role: str,
    tool_call_id: str,
    content: str,
) -> OpenAIToolMessage:
    """将工具结果格式化为 OpenAI 的 tool 消息格式。

    Args:
        role: 消息角色（OpenAI 工具结果为 "tool"）。
        tool_call_id: 对应的工具调用 ID。
        content: 工具执行结果文本。

    Returns:
        OpenAI 格式的 tool 消息（TypedDict）：
        {"role": "tool", "tool_call_id": "...", "content": "..."}
    """
    return {
        "role": role,
        "tool_call_id": tool_call_id,
        "content": content,
    }


def format_assistant_message_openai(
    text: str,
    tool_calls: list[ToolCall],
) -> OpenAIAssistantMessage:
    """将 assistant 文本与工具调用格式化为 OpenAI assistant 消息。

    Args:
        text: assistant 文本内容（可能为空字符串）。
        tool_calls: ToolCall 列表（可能为空）。

    Returns:
        OpenAI 格式的 assistant 消息（TypedDict）：
        - 无工具调用：{"role": "assistant", "content": text}
        - 有工具调用：{"role": "assistant", "content": text,
                    "tool_calls": [{"id", "type": "function",
                    "function": {"name", "arguments": json字符串}}]}
    """
    if not tool_calls:
        return {"role": "assistant", "content": text or ""}
    tool_call_dicts: list[OpenAIToolCall] = [
        {
            "id": tc.id,
            "type": "function",
            "function": {
                "name": tc.name,
                "arguments": json.dumps(tc.arguments, ensure_ascii=False),
            },
        }
        for tc in tool_calls
    ]
    return {
        "role": "assistant",
        "content": text or "",
        "tool_calls": tool_call_dicts,
    }
