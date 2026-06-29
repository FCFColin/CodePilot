"""上下文管理器。

维护对话历史、累计 token 用量，并在达到压缩阈值时触发压缩。
线程安全（asyncio.Lock），所有写操作都通过锁串行化。

压缩采用两阶段锁策略：持锁快照 -> 释放锁执行 LLM 压缩 -> 重新持锁合并，
确保压缩期间 add_message 不被阻塞。
"""

from __future__ import annotations

import asyncio
from typing import Any, TypedDict

import structlog

from codepilot.config import ContextConfig
from codepilot.context.compressor import ContextCompressor
from codepilot.context.token_counter import TokenCounter
from codepilot.context.types import CompressionStats
from codepilot.context.utils import split_messages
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
    """上下文管理器。

    职责：
    - 维护对话消息历史（self.messages）
    - 跟踪当前上下文总 token 数（self.total_tokens）
    - 在达到压缩阈值时触发压缩（maybe_compress）
    - 提供统计信息（get_stats）
    - 累计 input/output token 用量（来自 provider 的 Usage 事件）

    线程安全：所有写操作通过 asyncio.Lock 串行化。
    压缩期间释放锁以避免阻塞并发的 add_message 调用。
    """

    def __init__(
        self,
        config: ContextConfig,
        token_counter: TokenCounter,
        compressor: ContextCompressor | None = None,
        system_prompt: str = "",
    ) -> None:
        self.config = config
        self.token_counter = token_counter
        self.compressor = compressor
        self.system_prompt = system_prompt
        # 当前对话历史（不含 system_prompt 和 compressed_summary）
        self.messages: list[Message] = []
        # 压缩后的历史摘要（如有）
        self.compressed_summary: str = ""
        # 当前上下文总 token（system_prompt + summary + messages）
        self.total_tokens: int = 0
        # asyncio 锁，保证写操作串行化
        self._lock = asyncio.Lock()
        # 累计 input/output token 用量（来自 provider Usage 事件）
        self._usage: dict[str, int] = {"input": 0, "output": 0}
        # 压缩次数累计
        self._compression_count: int = 0
        # 无外部 compressor 时，用于 layered 策略的懒创建默认压缩器
        self._fallback_compressor: ContextCompressor | None = None

        # 初始化时计算 system_prompt 的 token
        self._recalculate_tokens()
        logger.debug(
            "上下文管理器已初始化",
            max_tokens=config.max_tokens,
            initial_tokens=self.total_tokens,
        )

    # ------------------------------------------------------------------
    # 消息添加
    # ------------------------------------------------------------------

    async def add_message(self, role: str, content: Any) -> None:
        """添加消息并更新 total_tokens。"""
        message = Message(role=role, content=content)
        await self.add_message_obj(message)

    async def add_message_obj(self, message: Message) -> None:
        """添加 Message 对象并更新 total_tokens。"""
        async with self._lock:
            self.messages.append(message)
            self.total_tokens += self.token_counter.count_message(message)
            logger.debug(
                "消息已添加",
                role=message.role,
                total_tokens=self.total_tokens,
                message_count=len(self.messages),
            )

    # ------------------------------------------------------------------
    # 上下文获取
    # ------------------------------------------------------------------

    async def get_context(self) -> list[dict[str, Any]]:
        """获取当前上下文（可能触发压缩）。

        返回格式：
        [system_prompt_message?] + [compressed_summary_message?] + messages

        - 若 preserve_system_prompt 为 True 且 system_prompt 非空，
          system_prompt 作为第一条 system 消息。
        - 若有 compressed_summary，作为 assistant 消息插入。
        """
        # 先检查是否需要压缩
        await self.maybe_compress()

        async with self._lock:
            context: list[dict[str, Any]] = []
            if self.config.preserve_system_prompt and self.system_prompt:
                context.append({"role": "system", "content": self.system_prompt})
            if self.compressed_summary:
                context.append(
                    {
                        "role": "assistant",
                        "content": (
                            "[Previous conversation summary]\n"
                            + self.compressed_summary
                        ),
                    }
                )
            context.extend(
                [{"role": m.role, "content": m.content} for m in self.messages]
            )
            return context

    # ------------------------------------------------------------------
    # 压缩
    # ------------------------------------------------------------------

    async def force_compress(self) -> CompressionStats:
        """手动触发压缩，返回压缩统计。

        同样采用两阶段锁策略：持锁快照 -> 释放锁压缩 -> 重新持锁合并。
        """
        return await self._maybe_compress_internal(force=True)

    async def maybe_compress(self) -> CompressionStats | None:
        """检查是否需要压缩，需要则触发。

        两阶段锁策略以避免阻塞并发 add_message：
        1. 持锁检查阈值、快照消息和配置
        2. 释放锁执行 LLM 压缩（不阻塞事件循环和其他协程）
        3. 重新持锁合并结果，保留压缩期间新增的消息

        触发条件：
        - total_tokens / max_tokens >= compression_threshold（0.70）：正常压缩
        - total_tokens / max_tokens >= critical_threshold（0.85）：强制压缩
          （减少保留轮数以释放更多空间）
        返回压缩统计或 None（未触发）。
        """
        return await self._maybe_compress_internal(force=False)

    async def _maybe_compress_internal(self, force: bool) -> CompressionStats | None:
        """压缩内部实现（两阶段锁策略）。

        Args:
            force: True 时跳过阈值检查，直接压缩。
        """
        # Phase 1: 持锁检查阈值并快照状态
        async with self._lock:
            if self.config.max_tokens <= 0:
                return None

            if not force:
                usage_ratio = self.total_tokens / self.config.max_tokens
                if usage_ratio < self.config.compression_threshold:
                    return None
            else:
                usage_ratio = (
                    self.total_tokens / self.config.max_tokens
                    if self.config.max_tokens > 0
                    else 0.0
                )

            original_preserve = self.config.preserve_recent_turns
            if usage_ratio >= self.config.critical_threshold:
                self.config.preserve_recent_turns = max(1, original_preserve // 2)
                logger.info(
                    "触发强制压缩",
                    usage_ratio=usage_ratio,
                    original_preserve=original_preserve,
                    reduced_preserve=self.config.preserve_recent_turns,
                )

            if not self.messages:
                self.config.preserve_recent_turns = original_preserve
                return CompressionStats(
                    before_tokens=self.total_tokens,
                    after_tokens=self.total_tokens,
                    messages_compressed=0,
                    strategy="none",
                )

            before_tokens = self.total_tokens
            messages_snapshot = list(self.messages)
            snapshot_len = len(messages_snapshot)
            is_layered = self.config.compression_strategy == "layered"
            preserve_turns = self.config.preserve_recent_turns
            max_tokens = self.config.max_tokens
            system_prompt = self.system_prompt
            existing_summary = self.compressed_summary

        # Phase 2: 释放锁，执行压缩（LLM 调用在此阶段，不阻塞 add_message）
        if is_layered:
            result = await self._run_layered_compress(
                messages_snapshot, system_prompt, before_tokens, max_tokens
            )
        else:
            result = await self._run_default_compress(
                messages_snapshot,
                preserve_turns,
                max_tokens,
                before_tokens,
                existing_summary,
            )

        if result is None:
            async with self._lock:
                self.config.preserve_recent_turns = original_preserve
            return CompressionStats(
                before_tokens=before_tokens,
                after_tokens=before_tokens,
                messages_compressed=0,
                strategy="none",
            )

        # Phase 3: 重新持锁，合并结果
        async with self._lock:
            self.config.preserve_recent_turns = original_preserve

            new_messages = (
                self.messages[snapshot_len:]
                if len(self.messages) > snapshot_len
                else []
            )

            self.messages = result.new_messages + new_messages

            if result.summary_text:
                if existing_summary:
                    self.compressed_summary = (
                        existing_summary + "\n\n" + result.summary_text
                    )
                else:
                    self.compressed_summary = result.summary_text

            self._recalculate_tokens()
            self._compression_count += 1

            result.stats.before_tokens = before_tokens
            result.stats.after_tokens = self.total_tokens

            logger.info(
                "压缩完成" if not is_layered else "分层压缩完成",
                before_tokens=before_tokens,
                after_tokens=self.total_tokens,
                messages_compressed=result.stats.messages_compressed,
                strategy=result.stats.strategy,
                compression_count=self._compression_count,
                new_messages_during_compress=len(new_messages),
            )
            return result.stats

    async def _run_default_compress(
        self,
        messages_snapshot: list[Message],
        preserve_turns: int,
        max_tokens: int,
        before_tokens: int,
        existing_summary: str,
    ) -> _CompressResult | None:
        """执行默认压缩策略（不持锁）。

        返回 _CompressResult 或 None（无可压缩内容）。
        """
        compressible, preserved = split_messages(messages_snapshot, preserve_turns)

        if not compressible:
            return None

        if self.compressor is not None:
            summary, stats, summary_message = await self.compressor.compress(
                messages_snapshot,
                preserve_recent_turns=preserve_turns,
                max_tokens=max_tokens,
            )
        else:
            summary, stats, summary_message = self._truncate_fallback(compressible)

        return _CompressResult(
            new_messages=preserved,
            summary_text=summary,
            stats=stats,
        )

    def _get_layered_compressor(self) -> Any:
        """获取 LayeredCompressor 实例（懒创建）。

        优先复用 ContextCompressor 内部的 LayeredCompressor，
        无外部 compressor 时创建独立实例。
        """
        if self.compressor is not None and hasattr(self.compressor, "_layered"):
            return self.compressor._layered  # type: ignore[union-attr]
        if self._fallback_compressor is not None and hasattr(
            self._fallback_compressor, "_layered"
        ):
            return self._fallback_compressor._layered  # type: ignore[union-attr]
        # 懒创建独立实例
        from codepilot.context.layered_compressor import LayeredCompressor

        return LayeredCompressor()

    async def _run_layered_compress(
        self,
        messages_snapshot: list[Message],
        system_prompt: str,
        before_tokens: int,
        max_tokens: int,
    ) -> _CompressResult | None:
        """执行分层压缩策略（不持锁）。

        返回 _CompressResult 或 None（无可压缩内容）。
        """
        if not messages_snapshot:
            return None

        dict_messages = [
            {"role": m.role, "content": m.content} for m in messages_snapshot
        ]

        layered = self._get_layered_compressor()
        compressed, layered_stats = await layered.compress(
            messages=dict_messages,
            system_prompt=system_prompt,
            current_tokens=before_tokens,
            max_tokens=max_tokens,
        )

        new_messages = [
            Message(role=m["role"], content=m.get("content", ""))
            for m in compressed
            if not m.get("_compressed")
        ]

        summary_parts = [
            m.get("content", "") for m in compressed if m.get("_compressed")
        ]
        summary_text = "\n\n".join(summary_parts) if summary_parts else ""

        if layered_stats.layers_applied:
            layered_stats.strategy = "layered:" + "+".join(layered_stats.layers_applied)
        else:
            layered_stats.strategy = "layered:none"

        return _CompressResult(
            new_messages=new_messages,
            summary_text=summary_text,
            stats=layered_stats,
        )

    def _truncate_fallback(
        self, compressible: list[Message]
    ) -> tuple[str, CompressionStats, dict[str, Any] | None]:
        """compressor 为 None 时的内联 truncate 策略。

        生成简短摘要并返回统计。
        """
        n_messages = len(compressible)
        tokens = self.token_counter.count_messages(compressible)
        summary = (
            f"[Earlier conversation truncated: {n_messages} messages, {tokens} tokens]"
        )
        stats = CompressionStats(
            before_tokens=tokens,
            after_tokens=self.token_counter.count_text(summary),
            messages_compressed=n_messages,
            strategy="truncate",
        )
        return summary, stats, None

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
        async with self._lock:
            self._usage["input"] += input_tokens
            self._usage["output"] += output_tokens

    # ------------------------------------------------------------------
    # 清空与重算
    # ------------------------------------------------------------------

    # ------------------------------------------------------------------
    # 回滚 API
    # ------------------------------------------------------------------

    async def truncate_to_turn(self, turn: int) -> int:
        """截断消息历史到指定轮次（user+assistant 对）。

        用于 /rollback 命令。持锁执行并重算 tokens。

        Args:
            turn: 保留最后 N 轮对话（每轮 = user + assistant）。

        Returns:
            被移除的消息数。
        """
        async with self._lock:
            keep_count = max(0, turn * 2)
            if keep_count >= len(self.messages):
                return 0
            removed = len(self.messages) - keep_count
            self.messages = self.messages[-keep_count:] if keep_count > 0 else []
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
        async with self._lock:
            self.messages = []
            self.compressed_summary = ""
            self._recalculate_tokens()
            logger.debug("上下文已清空", total_tokens=self.total_tokens)

    def _recalculate_tokens(self) -> None:
        """重新计算 total_tokens（system_prompt + summary + messages）。"""
        total = 0
        if self.system_prompt:
            total += self.token_counter.count_text(self.system_prompt)
        if self.compressed_summary:
            # summary 作为 assistant 消息插入，含 role 开销和前缀
            summary_msg_content = (
                "[Previous conversation summary]\n" + self.compressed_summary
            )
            total += self.token_counter.count_text(summary_msg_content)
            total += 4  # role 开销
        total += self.token_counter.count_messages(self.messages)
        self.total_tokens = total


class _CompressResult:
    """压缩结果容器（内部使用）。"""

    __slots__ = ("new_messages", "summary_text", "stats")

    def __init__(
        self,
        new_messages: list[Message],
        summary_text: str,
        stats: CompressionStats,
    ) -> None:
        self.new_messages = new_messages
        self.summary_text = summary_text
        self.stats = stats


__all__ = ["ContextManager", "ContextStats"]
