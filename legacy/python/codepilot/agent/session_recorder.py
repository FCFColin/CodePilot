"""会话记录服务。

替代 SessionRecorderMixin，通过组合注入到 AgentLoop。
所有方法静默失败——session 记录是增强功能，不应中断主流程。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

import structlog

if TYPE_CHECKING:
    from codepilot.session.manager import SessionManager

logger = structlog.get_logger(__name__)


class SessionRecorderService:
    """会话记录服务。

    替代 SessionRecorderMixin，通过组合注入到 AgentLoop。
    """

    def __init__(self, session_manager: SessionManager | None = None) -> None:
        self._session_manager = session_manager

    async def save_session(self) -> None:
        """保存会话记录到存储（静默失败）。"""
        if self._session_manager is None:
            return
        try:
            await self._session_manager.save()
        except Exception as e:
            logger.warning("会话保存失败", error=str(e))

    def record_message(self, role: str, content: str) -> None:
        """记录消息到 session（静默失败）。"""
        if self._session_manager is None:
            return
        try:
            self._session_manager.add_message(role, content)
        except Exception as e:
            logger.warning("session 记录消息失败", error=str(e))

    def record_tool_call(
        self,
        name: str,
        arguments: dict[str, Any],
        result: str,
        duration_ms: int,
    ) -> None:
        """记录工具调用到 session（静默失败）。"""
        if self._session_manager is None:
            return
        try:
            self._session_manager.record_tool_call(
                tool_name=name,
                arguments=arguments,
                result=result,
                duration_ms=duration_ms,
            )
        except Exception as e:
            logger.warning("session 记录工具调用失败", error=str(e))


__all__ = ["SessionRecorderService"]
