"""上下文模块共享工具函数。"""

from __future__ import annotations

from typing import Any

from codepilot.providers.base import Message


def split_messages(
    messages: list[Message],
    preserve_recent_turns: int,
    token_counter: Any = None,
    min_preserve_ratio: float = 0.0,
) -> tuple[list[Message], list[Message]]:
    """将消息列表分为（可压缩区, 保留区）。

    保留最后 preserve_recent_turns 轮对话（user+assistant 对）。
    一轮对话 = 一个 user 消息的位置开始。

    Args:
        messages: 消息列表。
        preserve_recent_turns: 保留最近 N 轮对话。
        token_counter: 可选的 TokenCounter 实例，用于计算 token 比例。
        min_preserve_ratio: 保留区最少占总 token 的比例（如 0.10 表示 10%）。
            仅在 token_counter 不为 None 时生效。

    Returns:
        (compressible, preserved) 元组。
    """
    if preserve_recent_turns <= 0 or not messages:
        return list(messages), []

    # 从末尾向前找 preserve_recent_turns 个 user 消息的位置
    user_indices: list[int] = []
    for i, msg in enumerate(messages):
        role = _get_role(msg)
        if role == "user":
            user_indices.append(i)

    # 不足 N 轮：全部保留，无可压缩区
    if len(user_indices) < preserve_recent_turns:
        return [], list(messages)

    split_idx = user_indices[-preserve_recent_turns]

    # 检查保留区 token 是否达到 min_preserve_ratio；若不足则向前扩展
    if token_counter is not None and min_preserve_ratio > 0:
        total_tokens = token_counter.count_messages(messages)
        min_preserve_tokens = int(total_tokens * min_preserve_ratio)
        preserved_tokens = token_counter.count_messages(messages[split_idx:])
        while preserved_tokens < min_preserve_tokens and split_idx > 0:
            split_idx = max(0, split_idx - 1)
            preserved_tokens = token_counter.count_messages(messages[split_idx:])

    compressible = list(messages[:split_idx])
    preserved = list(messages[split_idx:])
    return compressible, preserved


def _get_role(msg: Message | dict[str, Any]) -> str:
    """从 Message 对象或 dict 提取 role。"""
    if isinstance(msg, dict):
        return str(msg.get("role", ""))
    return str(getattr(msg, "role", ""))
