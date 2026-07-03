"""统一错误响应过滤模块。

对工具执行结果和错误响应中的敏感信息进行脱敏，
防止文件路径、环境变量、密钥等泄露到 LLM 上下文和 session 文件。

脱敏逻辑委托给 security._redactor 公共模块。
"""

from __future__ import annotations

import traceback

import structlog

from codepilot_security._redactor import sanitize_text
from codepilot_security.defaults import REDACTED_PLACEHOLDER

logger = structlog.get_logger(__name__)


def sanitize_error_response(
    error: Exception | str,
    *,
    include_traceback: bool = False,
) -> str:
    """过滤错误响应中的敏感信息。

    Args:
        error: 异常对象或错误字符串。
        include_traceback: 是否包含堆栈追踪（调试模式）。

    Returns:
        过滤后的安全错误字符串。
    """
    if isinstance(error, Exception):
        if include_traceback:
            tb = traceback.format_exception(type(error), error, error.__traceback__)
            raw = "".join(tb)
        else:
            raw = f"{type(error).__name__}: {error}"
    else:
        raw = error

    return sanitize_text(raw)


def sanitize_tool_result(
    result: str,
    *,
    max_length: int = 4000,
) -> str:
    """过滤工具执行结果中的敏感信息。

    Args:
        result: 工具执行结果字符串。
        max_length: 最大输出长度（超出截断）。

    Returns:
        过滤后的安全结果字符串。
    """
    sanitized = sanitize_text(result)
    if len(sanitized) > max_length:
        sanitized = sanitized[:max_length] + "\n...[truncated]"
    return sanitized


__all__ = [
    "sanitize_error_response",
    "sanitize_tool_result",
    "REDACTED_PLACEHOLDER",
]
