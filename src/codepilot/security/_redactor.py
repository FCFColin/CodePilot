"""敏感信息脱敏公共模块。

汇集所有脱敏正则模式与函数，消除 output_filter / session/manager /
command_filter 中的重复定义。
"""

from __future__ import annotations

import re

from codepilot.security.defaults import REDACTED_PLACEHOLDER, SENSITIVE_KEY_PATTERNS

# 值级别脱敏正则：匹配 keyword=value / keyword: value / "key": "value" 格式
_VALUE_REDACT_PATTERNS = [
    re.compile(
        rf"({kw})['\"]?\s*[:=]\s*\S+",
        re.IGNORECASE,
    )
    for kw in SENSITIVE_KEY_PATTERNS
]

# 环境变量赋值中的敏感 key（含 PASSWORD/TOKEN/SECRET/KEY/CREDENTIAL 等）
_ENV_VAR_PATTERN = re.compile(
    r"\b([A-Z][A-Z0-9_]*(?:PASSWORD|TOKEN|SECRET|KEY|CREDENTIAL)[A-Z0-9_]*)=\S+",
    re.IGNORECASE,
)

# 普通环境变量名（大写+数字+下划线，长度>=3）
_ENV_NAME_PATTERN = re.compile(r"\b([A-Z][A-Z0-9_]{2,})=\S+")

# 内部文件路径（Windows + Unix）
_PATH_PATTERNS = [
    re.compile(r"[A-Za-z]:[/\\][^\s'\"]+", re.IGNORECASE),  # Windows
    re.compile(
        r"/(?:home|usr|var|etc|opt|tmp|root|app|src|build)/[^\s'\"]+"
    ),  # Unix
]


def redact_sensitive_values(text: str) -> str:
    """脱敏文本中敏感关键词后的值。

    匹配 password=xxx、api_key: xxx、"token": "xxx" 等格式，
    将值替换为 REDACTED_PLACEHOLDER。
    """
    result = text
    for pattern in _VALUE_REDACT_PATTERNS:
        result = pattern.sub(
            lambda m: m.group(1) + "=" + REDACTED_PLACEHOLDER,
            result,
        )
    return result


def redact_env_vars(text: str) -> str:
    """脱敏环境变量赋值。

    匹配 VAR=value 格式，将值替换为 REDACTED_PLACEHOLDER。
    优先匹配含 PASSWORD/TOKEN/SECRET/KEY/CREDENTIAL 的变量名，
    再匹配普通大写变量名。
    """
    result = text
    result = _ENV_VAR_PATTERN.sub(
        lambda m: m.group(1) + "=" + REDACTED_PLACEHOLDER,
        result,
    )
    result = _ENV_NAME_PATTERN.sub(
        lambda m: m.group(1) + "=" + REDACTED_PLACEHOLDER,
        result,
    )
    return result


def redact_paths(text: str) -> str:
    """脱敏内部文件路径。"""
    result = text
    for pattern in _PATH_PATTERNS:
        result = pattern.sub(REDACTED_PLACEHOLDER, result)
    return result


def sanitize_text(text: str) -> str:
    """完整脱敏：路径 + 环境变量 + 敏感值。"""
    result = text
    result = redact_paths(result)
    result = redact_env_vars(result)
    result = redact_sensitive_values(result)
    return result


__all__ = [
    "REDACTED_PLACEHOLDER",
    "SENSITIVE_KEY_PATTERNS",
    "_VALUE_REDACT_PATTERNS",
    "_ENV_VAR_PATTERN",
    "_ENV_NAME_PATTERN",
    "_PATH_PATTERNS",
    "redact_sensitive_values",
    "redact_env_vars",
    "redact_paths",
    "sanitize_text",
]