"""统一错误响应过滤模块。

企业理由：OWASP Top 10 A05（安全配置错误）要求错误响应不泄露内部实现细节。
错误信息中可能包含文件路径、堆栈追踪、数据库错误等敏感信息，
需要统一过滤后再返回给用户/LLM。
"""

from __future__ import annotations

import re
import traceback

import structlog

logger = structlog.get_logger(__name__)

# 匹配内部文件路径的正则（Windows + Unix）
_PATH_PATTERNS = [
    re.compile(r"[A-Za-z]:[/\\][^\s'\"]+", re.IGNORECASE),  # Windows 路径
    re.compile(
        r"/(?:home|usr|var|etc|opt|tmp|root|app|src|build)/[^\s'\"]+"
    ),  # Unix 路径
]

# 匹配环境变量名的正则
_ENV_VAR_PATTERN = re.compile(r"\b[A-Z][A-Z0-9_]{2,}\b")

# 敏感关键词
_SENSITIVE_KEYWORDS = frozenset(
    {
        "password",
        "secret",
        "token",
        "api_key",
        "apikey",
        "credential",
        "private_key",
    }
)

_REDACTED = "[REDACTED]"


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

    return _sanitize_text(raw)


def _sanitize_text(text: str) -> str:
    """过滤文本中的敏感信息。"""
    result = text

    # 过滤内部文件路径
    for pattern in _PATH_PATTERNS:
        result = pattern.sub(_REDACTED, result)

    # 过滤环境变量名（后跟 = 和值的情况）
    result = re.sub(
        r"\b([A-Z][A-Z0-9_]{2,})=\S+",
        r"\1=" + _REDACTED,
        result,
    )

    # 过滤敏感关键词后跟的值
    for keyword in _SENSITIVE_KEYWORDS:
        result = re.sub(
            rf"{keyword}['\"]?\s*[:=]\s*\S+",
            f"{keyword}={_REDACTED}",
            result,
            flags=re.IGNORECASE,
        )

    return result


def sanitize_tool_result(
    result: str,
    *,
    max_length: int = 10000,
) -> str:
    """过滤工具执行结果中的敏感信息。

    Args:
        result: 工具执行结果字符串。
        max_length: 最大长度，超出截断。

    Returns:
        过滤后的安全结果字符串。
    """
    sanitized = _sanitize_text(result)
    if len(sanitized) > max_length:
        sanitized = sanitized[:max_length] + "\n...[truncated]"
    return sanitized


__all__ = [
    "sanitize_error_response",
    "sanitize_tool_result",
]
