"""Truncate compression strategy."""

from __future__ import annotations

from typing import Any

from codepilot.providers.base import Message


def _compress_truncate(compressible: list[Message], token_counter: Any) -> str:
    """truncate 策略：丢弃可压缩区，生成简短摘要。"""
    n_messages = len(compressible)
    tokens = token_counter.count_messages(compressible)
    return f"[Earlier conversation truncated: {n_messages} messages, {tokens} tokens]"
