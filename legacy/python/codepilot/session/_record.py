"""会话记录类型定义。

提供 SessionRecord TypedDict、SessionError 异常及 session_id 校验工具。
"""

from __future__ import annotations

import re
from typing import Any, TypedDict

from codepilot_foundation.exceptions import CodePilotError


# session_id 合法字符正则：仅允许字母、数字、连字符、下划线
_SESSION_ID_PATTERN = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9\-_]*$")


def _validate_session_id(session_id: str) -> None:
    """校验 session_id 是否安全（拒绝路径遍历尝试）。

    Args:
        session_id: 会话 ID。

    Raises:
        SessionError: session_id 含非法字符或路径分隔符时抛出。
    """
    if not session_id or not _SESSION_ID_PATTERN.match(session_id):
        raise SessionError(
            f"invalid session_id: {session_id!r} "
            "(only alphanumeric characters and hyphens are allowed)"
        )


class SessionError(CodePilotError):
    """会话相关错误。"""


class SessionRecord(TypedDict):
    """会话记录结构。

    Attributes:
        session_id: 会话唯一标识（uuid4 前 8 位 + 时间戳）。
        start_time: 会话开始时间（ISO 8601）。
        end_time: 会话结束时间（ISO 8601），未结束时为 None。
        workspace_root: 工作区根目录。
        messages: 对话消息列表（每条含 role/content）。
        tool_calls: 工具调用记录列表（含 tool_name/arguments/result/
            duration_ms/timestamp）。
        token_usage: token 用量统计（含 input_tokens/output_tokens/total）。
        provider: LLM provider 名称。
        model: 模型名称。
    """

    session_id: str
    start_time: str
    end_time: str | None
    workspace_root: str
    messages: list[dict[str, Any]]
    tool_calls: list[dict[str, Any]]
    token_usage: dict[str, Any]
    provider: str
    model: str
    schema_version: int
