"""Provider 抽象接口定义。

定义 AgentEvent 事件类型、Message 消息结构、BaseProvider 抽象基类，
以及 OpenAI / Anthropic 两种后端的消息 TypedDict，统一交互接口。
"""

from __future__ import annotations

import re
from collections.abc import AsyncIterator
from typing import Any, TypedDict

from codepilot_foundation.protocols._core import (
    AgentEvent,
    Done,
    Message,
    TextDelta,
    ThinkingDelta,
    ToolCall,
    ToolCallResult,
    Usage,
)
from codepilot_foundation.protocols._provider import ProviderProtocol

# ============================================================================
# OpenAI 消息 TypedDict
# ============================================================================


class OpenAIToolCallFunction(TypedDict):
    """OpenAI 工具调用中的 function 子结构。"""

    name: str
    arguments: str  # JSON 字符串


class OpenAIToolCall(TypedDict):
    """OpenAI 工具调用结构。"""

    id: str
    type: str  # "function"
    function: OpenAIToolCallFunction


class OpenAIToolMessage(TypedDict):
    """OpenAI tool 角色消息（工具执行结果回传）。"""

    role: str  # "tool"
    tool_call_id: str
    content: str


class OpenAIAssistantMessage(TypedDict, total=False):
    """OpenAI assistant 角色消息。

    total=False 以兼容无 tool_calls 的场景；role 与 content 在实际产出时始终存在。
    """

    role: str  # "assistant"
    content: str
    tool_calls: list[OpenAIToolCall]


# ============================================================================
# Anthropic 消息 TypedDict
# ============================================================================


class AnthropicToolResultBlock(TypedDict, total=False):
    """Anthropic tool_result content block。"""

    type: str  # "tool_result"
    tool_use_id: str
    content: str
    is_error: bool


class AnthropicToolResultMessage(TypedDict):
    """Anthropic 工具结果消息（role 为 user，content 为 tool_result block 列表）。"""

    role: str  # "user"
    content: list[AnthropicToolResultBlock]


class AnthropicTextBlock(TypedDict):
    """Anthropic text content block。"""

    type: str  # "text"
    text: str


class AnthropicToolUseBlock(TypedDict):
    """Anthropic tool_use content block。"""

    type: str  # "tool_use"
    id: str
    name: str
    input: dict[str, Any]


class AnthropicAssistantMessage(TypedDict):
    """Anthropic assistant 角色消息。"""

    role: str  # "assistant"
    content: list[AnthropicTextBlock | AnthropicToolUseBlock]


# ============================================================================
# BaseProvider 抽象基类
# ============================================================================


class BaseProvider(ProviderProtocol):
    """Provider 抽象基类。

    统一不同 LLM 后端（OpenAI 兼容、Anthropic）的交互接口，
    通过 async chat 方法返回 AgentEvent 流。
    """

    api_version: str = "v1"

    def native_tools(self, registry: Any = None) -> list[dict[str, Any]]:
        """返回该 provider 原生格式的工具定义列表。

        由各 provider 自行决定工具 schema 方言，使 AgentLoop 无需对具体
        provider 类型做判断。默认采用 OpenAI function 方言（最常见），
        Anthropic 等非 OpenAI 协议的 provider 应覆盖此方法。

        Args:
            registry: ToolRegistry，提供 to_openai_format / to_anthropic_format。

        Returns:
            provider 原生格式的工具定义列表。
        """
        if registry is None:
            return []
        return registry.to_openai_format()

    @property
    def tool_result_role(self) -> str:
        """工具结果消息在该 provider 协议中的角色。

        默认 "tool"（OpenAI 兼容）；Anthropic 覆盖为 "user"
        （tool_result 作为 user 消息的 content block）。
        """
        return "tool"

    async def chat(
        self,
        messages: list[Message],
        tools: Any = None,
        system_prompt: str = "",
        stream: bool = True,
    ) -> AsyncIterator[AgentEvent]:
        """发送消息并获取响应，统一返回 AgentEvent 流。

        此方法为 async generator，实现中通过 yield 产出 AgentEvent。

        Args:
            messages: 消息历史列表（Message 对象或 provider-native dict）。
            tools: 可选的工具定义列表（provider 原生格式）。
            system_prompt: 系统提示词。
            stream: 是否流式返回。

        Yields:
            AgentEvent 事件流。
        """
        raise NotImplementedError

    def format_tool_result(
        self,
        role: str,
        tool_call_id: str,
        content: str,
    ) -> Any:
        """将工具执行结果格式化为 provider 原生消息。

        Args:
            role: 消息角色（OpenAI 为 "tool"，Anthropic 为 "user"）。
            tool_call_id: 对应的工具调用 ID。
            content: 工具执行结果文本。

        Returns:
            provider 原生格式的工具结果消息（TypedDict）。
        """
        raise NotImplementedError

    def format_assistant_message(
        self,
        text: str,
        tool_calls: list[ToolCall],
    ) -> Any:
        """将 assistant 文本与工具调用格式化为 provider 原生消息。

        Args:
            text: assistant 文本内容（可能为空字符串）。
            tool_calls: ToolCall 列表（可能为空）。

        Returns:
            provider 原生格式的 assistant 消息（TypedDict）。
        """
        raise NotImplementedError


def repair_json(s: str) -> str:
    """尝试修复常见的 JSON 格式错误。

    补全未闭合的括号，删除尾随逗号。
    """
    # 补全未闭合的括号
    open_braces = s.count("{") - s.count("}")
    s += "}" * max(0, open_braces)
    open_brackets = s.count("[") - s.count("]")
    s += "]" * max(0, open_brackets)
    # 删除尾随逗号（在补全括号之后，确保能匹配到逗号+闭合括号）
    s = re.sub(r",\s*([}\]])", r"\1", s)
    return s


__all__ = [
    "TextDelta",
    "ThinkingDelta",
    "ToolCall",
    "Usage",
    "Done",
    "AgentEvent",
    "Message",
    "ToolCallResult",
    "BaseProvider",
    "repair_json",
    "OpenAIToolCallFunction",
    "OpenAIToolCall",
    "OpenAIToolMessage",
    "OpenAIAssistantMessage",
    "AnthropicToolResultBlock",
    "AnthropicToolResultMessage",
    "AnthropicTextBlock",
    "AnthropicToolUseBlock",
    "AnthropicAssistantMessage",
]
