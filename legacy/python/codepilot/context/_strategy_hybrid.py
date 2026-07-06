"""Hybrid compression strategy."""

from __future__ import annotations

from typing import Any

import structlog

from codepilot.providers.base import BaseProvider, Message

from codepilot.context._strategy_helpers import _get_content, _is_tool_output, _truncate_large_tool_results
from codepilot.context._strategy_summary import _compress_summary
from codepilot.context._strategy_truncate import _compress_truncate

logger = structlog.get_logger(__name__)


async def _compress_hybrid(
    compressible: list[Message],
    provider: BaseProvider | None,
    token_counter: Any,
) -> str:
    """hybrid 策略：工具输出截断 + 对话部分 summary/truncate。

    优先压缩顺序：文件内容 > 命令输出 > 对话历史。
    先截断超大工具结果，再对剩余对话做 summary/truncate。
    """
    # 第零步：截断超大工具结果（>2000 tokens 的单条结果）
    truncated_list = _truncate_large_tool_results(compressible)

    # 第一步：对工具输出/大段命令输出做截断，得到精简后的消息列表
    truncated_messages: list[Message] = []
    truncated_summary_parts: list[str] = []
    for msg in truncated_list:
        content = _get_content(msg)
        if _is_tool_output(content):
            # 工具输出：截断为简短标记
            tokens = token_counter.count_message(msg)
            truncated_summary_parts.append(f"[Tool output truncated: {tokens} tokens]")
        else:
            truncated_messages.append(msg)

    # 第二步：对剩余对话部分用 summary（provider 可用）或 truncate
    if truncated_messages:
        if provider is not None:
            conversation_summary = await _compress_summary(
                truncated_messages, provider, token_counter
            )
        else:
            conversation_summary = _compress_truncate(truncated_messages, token_counter)
    else:
        conversation_summary = ""

    # 合并摘要
    parts: list[str] = []
    if truncated_summary_parts:
        parts.append("\n".join(truncated_summary_parts))
    if conversation_summary:
        parts.append(conversation_summary)
    return "\n\n".join(parts)
