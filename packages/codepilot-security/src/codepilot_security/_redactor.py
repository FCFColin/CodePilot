from __future__ import annotations

import re

from codepilot_security.defaults import REDACTED_PLACEHOLDER, SENSITIVE_KEY_PATTERNS

_VALUE_REDACT_PATTERNS = [
    re.compile(
        rf"({kw})['\"]?\s*[:=]\s*\S+",
        re.IGNORECASE,
    )
    for kw in SENSITIVE_KEY_PATTERNS
]

_ENV_VAR_PATTERN = re.compile(
    r"\b([A-Z][A-Z0-9_]*(?:PASSWORD|TOKEN|SECRET|KEY|CREDENTIAL)[A-Z0-9_]*)=\S+",
    re.IGNORECASE,
)

_ENV_NAME_PATTERN = re.compile(r"\b([A-Z][A-Z0-9_]{2,})=\S+")

_PATH_PATTERNS = [
    re.compile(r"[A-Za-z]:[/\\][^\s'\"]+", re.IGNORECASE),
    re.compile(r"/(?:home|usr|var|etc|opt|tmp|root|app|src|build)/[^\s'\"]+"),
]


def redact_sensitive_values(text: str) -> str:
    result = text
    for pattern in _VALUE_REDACT_PATTERNS:
        result = pattern.sub(
            lambda m: m.group(1) + "=" + REDACTED_PLACEHOLDER,
            result,
        )
    return result


def redact_env_vars(text: str) -> str:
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
    result = text
    for pattern in _PATH_PATTERNS:
        result = pattern.sub(REDACTED_PLACEHOLDER, result)
    return result


def sanitize_text(text: str) -> str:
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
