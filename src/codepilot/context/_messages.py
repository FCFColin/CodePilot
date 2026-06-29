"""上下文消息管理。

从 ContextManager 中提取的消息操作逻辑，独立为可测试模块。
"""

from __future__ import annotations

import asyncio
from typing import Any

import structlog

from codepilot.context.token_counter import TokenCounter
from codepilot.providers.base import Message

logger = structlog.get_logger(__name__)


class MessageStore:
    """消息存储与管理。"""

    def __init__(self, token_counter: TokenCounter) -> None:
        self._token_counter = token_counter
        self._lock = asyncio.Lock()
        self._messages: list[Message] = []
        self._total_tokens: int = 0

    @property
    def messages(self) -> list[Message]:
        return self._messages

    @messages.setter
    def messages(self, value: list[Message]) -> None:
        self._messages = value

    @property
    def total_tokens(self) -> int:
        return self._total_tokens

    @total_tokens.setter
    def total_tokens(self, value: int) -> None:
        self._total_tokens = value

    async def add_message(self, role: str, content: Any) -> None:
        """添加消息并更新 total_tokens。"""
        message = Message(role=role, content=content)
        await self.add_message_obj(message)

    async def add_message_obj(self, message: Message) -> None:
        """添加 Message 对象并更新 total_tokens。"""
        async with self._lock:
            self._messages.append(message)
            self._total_tokens += self._token_counter.count_message(message)
            logger.debug(
                "消息已添加",
                role=message.role,
                total_tokens=self._total_tokens,
                message_count=len(self._messages),
            )

    def recalculate_tokens(
        self,
        system_prompt: str,
        compressed_summary: str,
        token_counter: TokenCounter,
    ) -> None:
        """重新计算 total_tokens。"""
        total = 0
        if system_prompt:
            total += token_counter.count_text(system_prompt)
        if compressed_summary:
            summary_msg_content = (
                "[Previous conversation summary]\n" + compressed_summary
            )
            total += token_counter.count_text(summary_msg_content)
            total += 4  # role 开销
        total += token_counter.count_messages(self._messages)
        self._total_tokens = total

    async def truncate_to_turn(self, turn: int) -> int:
        """截断消息历史到指定轮次。"""
        async with self._lock:
            keep_count = max(0, turn * 2)
            if keep_count >= len(self._messages):
                return 0
            removed = len(self._messages) - keep_count
            self._messages = self._messages[-keep_count:] if keep_count > 0 else []
            return removed

    async def clear(self) -> None:
        """清空消息历史。"""
        async with self._lock:
            self._messages = []
            logger.debug("消息已清空", message_count=0)

    def get_context(
        self,
        system_prompt: str,
        compressed_summary: str,
        preserve_system_prompt: bool,
    ) -> list[dict[str, Any]]:
        """获取当前上下文。"""
        context: list[dict[str, Any]] = []
        if preserve_system_prompt and system_prompt:
            context.append({"role": "system", "content": system_prompt})
        if compressed_summary:
            context.append(
                {
                    "role": "assistant",
                    "content": (
                        "[Previous conversation summary]\n"
                        + compressed_summary
                    ),
                }
            )
        context.extend(
            [{"role": m.role, "content": m.content} for m in self._messages]
        )
        return context


__all__ = ["MessageStore"]