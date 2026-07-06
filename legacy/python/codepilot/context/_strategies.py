"""压缩策略实现和辅助方法。

从 ContextCompressor 中提取的策略函数和辅助函数，供 compressor.py 导入使用。
"""

from __future__ import annotations

import asyncio
import json
from datetime import UTC, datetime
from typing import Any

import structlog

from codepilot.providers.base import Message

from codepilot.context._strategy_helpers import (
    _block_to_text,
    _content_to_text,
    _get_content,
    _get_role,
    _is_tool_output,
    _messages_to_text,
    _truncate_large_tool_results,
)
from codepilot.context._strategy_summary import _compress_summary
from codepilot.context._strategy_truncate import _compress_truncate
from codepilot.context._strategy_hybrid import _compress_hybrid

logger = structlog.get_logger(__name__)


# ------------------------------------------------------------------
# 历史写入
# ------------------------------------------------------------------


async def _append_history(
    messages: list[Message],
    history_file: str,
) -> None:
    """将完整历史追加写入 history_file（JSONL 格式）。

    用 asyncio.to_thread 包装同步文件操作。
    每行：{"timestamp": ..., "role": ..., "content": ...}
    """
    if not messages:
        return

    # 预先构造行数据（避免在子线程访问对象属性时引发问题）
    lines: list[str] = []
    now = datetime.now(UTC).isoformat()
    for msg in messages:
        role = _get_role(msg)
        content = _get_content(msg)
        # content 序列化为字符串（list/dict 转 JSON 字符串）
        if isinstance(content, list | dict):
            content_str = json.dumps(content, ensure_ascii=False)
        elif content is None:
            content_str = ""
        else:
            content_str = str(content)
        record = {
            "timestamp": now,
            "role": role,
            "content": content_str,
        }
        lines.append(json.dumps(record, ensure_ascii=False))

    await asyncio.to_thread(_write_lines, lines, history_file)


def _write_lines(lines: list[str], history_file: str) -> None:
    """同步写入 JSONL 文件（追加模式）。"""
    try:
        with open(history_file, "a", encoding="utf-8") as f:
            for line in lines:
                f.write(line + "\n")
    except OSError as exc:
        # 写入失败时记录日志，不阻塞压缩主流程
        logger.warning(
            "历史文件写入失败",
            history_file=history_file,
            error=str(exc),
        )
