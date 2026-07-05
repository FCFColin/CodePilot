"""工具格式定义与常量。

集中管理 OpenAI/Anthropic 工具定义 TypedDict、ToolPolicy 枚举及默认审批操作列表。
"""

from __future__ import annotations

from enum import Enum
from typing import Any, Final, TypedDict


class ToolPolicy(str, Enum):
    """工具安全策略。
    
    声明式定义工具的安全行为：
    - ALLOWED_WITHOUT_PERMISSION: 自动允许，如读文件
    - ALLOWED_WITH_PERMISSION: 需要用户确认，如写文件/执行命令
    - DENIED: 系统级拒绝，如某些危险操作
    """

    ALLOWED_WITHOUT_PERMISSION = "allowed_without_permission"
    ALLOWED_WITH_PERMISSION = "allowed_with_permission"
    DENIED = "denied"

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
