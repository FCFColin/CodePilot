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


def convert_messages_anthropic(
    messages: Sequence[Message | dict[str, Any]],
) -> list[dict[str, Any]]:
    """将 Message 列表转换为 Anthropic 消息格式。

    - str content → {"role", "content"} 格式
    - list content → 透传（Anthropic content blocks，含 thinking blocks）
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
            # list content 直接透传（保留 thinking blocks）；
            # str content 转为标准格式
            result.append({"role": msg.role, "content": msg.content})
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


def convert_messages_openai(
    messages: Sequence[Message | dict[str, Any]],
) -> list[dict[str, Any]]:
    """将 Message 列表转换为 OpenAI 消息格式。

    - str content → 标准 {"role", "content"} 格式
    - list/dict content → 透传（已为 provider-native 结构）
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
            result.append({"role": msg.role, "content": msg.content})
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
