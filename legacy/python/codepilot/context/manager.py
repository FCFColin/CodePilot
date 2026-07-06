"""上下文管理器。

维护对话历史、累计 token 用量，并在达到压缩阈值时触发压缩。
线程安全（asyncio.Lock），所有写操作都通过锁串行化。

压缩采用两阶段锁策略：持锁快照 -> 释放锁执行 LLM 压缩 -> 重新持锁合并，
确保压缩期间 add_message 不被阻塞。

消息操作委托给 MessageStore。

支持可选的 SystemContext 插件式上下文提供者（P0 Context Provider 架构）。
"""

from __future__ import annotations

from typing import Any, TypedDict

import structlog

from codepilot.config import ContextConfig
from codepilot.context._compression import _maybe_compress_internal
from codepilot.context._messages import MessageStore
from codepilot.context.compressor import ContextCompressor
from codepilot.context.providers import SystemContext
from codepilot.context.token_counter import TokenCounter
from codepilot.context.types import CompressionStats
from codepilot.providers.base import Message

logger = structlog.get_logger(__name__)


class ContextStats(TypedDict):
    """上下文统计信息。"""

    total_tokens: int
    max_tokens: int
    utilization: float
    message_count: int
    compression_count: int


class ContextManager:
    """上下文管理器。"""

    def __init__(
        self,
        config: ContextConfig,
        token_counter: TokenCounter,
        compressor: ContextCompressor | None = None,
        system_prompt: str = "",
        system_context: SystemContext | None = None,
    ) -> None:
        self.config = config
        self.token_counter = token_counter
        self.compressor = compressor
        self.system_prompt = system_prompt
        self.system_context = system_context
        self._store = MessageStore(token_counter)
        self.compressed_summary: str = ""
        self._usage: dict[str, int] = {"input": 0, "output": 0}
        self._compression_count: int = 0
        self._fallback_compressor: ContextCompressor | None = None

        self._recalculate_tokens()
        logger.debug(
            "上下文管理器已初始化",
            max_tokens=config.max_tokens,
            initial_tokens=self.total_tokens,
        )

    # ------------------------------------------------------------------
    # 属性代理（向后兼容）
    # ------------------------------------------------------------------

    @property
    def messages(self) -> list[Message]:
        return self._store.messages

    @messages.setter
    def messages(self, value: list[Message]) -> None:
        self._store.messages = value

    @property
    def total_tokens(self) -> int:
        return self._store.total_tokens

    # ------------------------------------------------------------------
    # 消息添加（委托到 MessageStore）
    # ------------------------------------------------------------------

    async def add_message(self, role: str, content: Any) -> None:
        await self._store.add_message(role, content)

    async def add_message_obj(self, message: Message) -> None:
        await self._store.add_message_obj(message)

    # ------------------------------------------------------------------
    # 上下文获取
    # ------------------------------------------------------------------

    async def refresh_system_context(self) -> None:
        """手动刷新 SystemContext 提供者缓存（由 AgentLoop 迭代调用）。"""
        if self.system_context is not None:
            await self.system_context.refresh()

    async def get_context(self) -> list[dict[str, Any]]:
        """获取当前上下文（可能触发压缩，加载 SystemContext 提供者）。"""
        await self.maybe_compress()
        effective_prompt = await self._build_effective_prompt()
        async with self._store._lock:
            return self._store.get_context(
                effective_prompt,
                self.compressed_summary,
                self.config.preserve_system_prompt,
            )

    async def _build_effective_prompt(self) -> str:
        """合并基础 system_prompt 与 SystemContext 提供者内容。"""
        if self.system_context is None:
            return self.system_prompt
        provider_content = await self.system_context.render()
        if provider_content:
            return f"{self.system_prompt}\n\n{provider_content}"
        return self.system_prompt

    # ------------------------------------------------------------------
    # 压缩
    # ------------------------------------------------------------------

    async def force_compress(self) -> CompressionStats | None:
        """手动触发压缩，返回压缩统计。"""
        return await self._compress(force=True)

    async def maybe_compress(self) -> CompressionStats | None:
        """检查是否需要压缩，需要则触发。"""
        return await self._compress(force=False)

    async def _compress(self, force: bool) -> CompressionStats | None:
        """委托到 _compression 模块执行压缩。"""
        return await _maybe_compress_internal(
            force=force,
            store=self._store,
            config=self.config,
            get_compressed_summary=lambda: self.compressed_summary,
            set_compressed_summary=lambda s: setattr(self, "compressed_summary", s),
            compressor=self.compressor,
            fallback_compressor=self._fallback_compressor,
            token_counter=self.token_counter,
            system_prompt=self.system_prompt,
            recalculate_tokens=self._recalculate_tokens,
            get_compression_count=lambda: self._compression_count,
            set_compression_count=lambda c: setattr(self, "_compression_count", c),
        )

    # ------------------------------------------------------------------
    # 统计与用量
    # ------------------------------------------------------------------

    def get_stats(self) -> ContextStats:
        """返回统计信息。"""
        utilization = 0.0
        if self.config.max_tokens > 0:
            utilization = self.total_tokens / self.config.max_tokens
        return ContextStats(
            total_tokens=self.total_tokens,
            max_tokens=self.config.max_tokens,
            utilization=utilization,
            message_count=len(self.messages),
            compression_count=self._compression_count,
        )

    async def update_usage(self, input_tokens: int, output_tokens: int) -> None:
        """更新累计用量（来自 provider 的 Usage 事件）。"""
        async with self._store._lock:
            self._usage["input"] += input_tokens
            self._usage["output"] += output_tokens

    # ------------------------------------------------------------------
    # 清空与重算
    # ------------------------------------------------------------------

    async def truncate_to_turn(self, turn: int) -> int:
        """截断消息历史到指定轮次。"""
        async with self._store._lock:
            removed = await self._store.truncate_to_turn(turn)
            self._recalculate_tokens()
            logger.info(
                "消息已截断",
                turn=turn,
                removed=removed,
                remaining=len(self.messages),
                total_tokens=self.total_tokens,
            )
            return removed

    async def clear(self) -> None:
        """清空对话历史（保留 system_prompt）。"""
        async with self._store._lock:
            await self._store.clear()
            self.compressed_summary = ""
            self._recalculate_tokens()
            logger.debug("上下文已清空", total_tokens=self.total_tokens)

    def _recalculate_tokens(self) -> None:
        """重新计算 total_tokens。"""
        self._store.recalculate_tokens(
            self.system_prompt,
            self.compressed_summary,
            self.token_counter,
        )


__all__ = ["ContextManager", "ContextStats"]
