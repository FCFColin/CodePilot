"""工具格式定义与常量。

集中管理 OpenAI/Anthropic 工具定义 TypedDict 及默认审批操作列表。
"""

from __future__ import annotations

from typing import Any, Final, TypedDict

# 需审批的默认操作类型
DEFAULT_APPROVAL_OPS: Final[list[str]] = [
    "file_write",
    "file_edit",
    "shell_exec",
    "mcp_tool",
]


# ============================================================================
# Provider 工具定义 TypedDict
# ============================================================================


class OpenAIFunctionDef(TypedDict):
    """OpenAI function 子结构。"""

    name: str
    description: str
    parameters: dict[str, Any]


class OpenAIToolDef(TypedDict):
    """OpenAI 工具定义（type=function 包装层）。"""

    type: str  # "function"
    function: OpenAIFunctionDef


class AnthropicToolDef(TypedDict):
    """Anthropic 工具定义（扁平结构）。"""

    name: str
    description: str
    input_schema: dict[str, Any]
