"""上下文压缩器。

单一可配置压缩子系统，提供四种策略：
- summary：调用 provider.chat 用结构化提示压缩可压缩区
- truncate：直接丢弃可压缩区，生成简短摘要
- hybrid：工具输出截断 + 对话部分 summary/truncate
- layered：四层渐进压缩（40/60/75/88），由内部持有的 LayeredCompressor 执行

策略统一由 config.context.compression_strategy 选择。LayeredCompressor 作为本压缩器
的一种内部策略由 compress_layered 暴露，调用方（ContextManager）只依赖单一压缩器对象。
压缩前将完整历史追加写入 history_file（JSONL 格式）。
"""

from __future__ import annotations

from typing import Any, Literal

import structlog

from codepilot.context._strategies import (
    _append_history,
    _compress_hybrid,
    _compress_summary,
    _compress_truncate,
)
from codepilot.context.layered_compressor import LayeredCompressor
from codepilot.context.token_counter import TokenCounter
from codepilot.context.types import CompressionStats
from codepilot.context.utils import split_messages
from codepilot.providers.base import BaseProvider, Message

logger = structlog.get_logger(__name__)

# 压缩策略类型（单一配置开关 compression_strategy 的取值集合）
CompressionStrategy = Literal["summary", "truncate", "hybrid", "layered"]


class ContextCompressor:
    """上下文压缩器。

    根据 strategy 选择压缩方式：
    - "summary"：用 provider 生成结构化摘要（provider 不可用时回退 truncate）
    - "truncate"：丢弃可压缩区，生成简短摘要
    - "hybrid"：工具输出截断 + 对话部分 summary/truncate
    """

    def __init__(
        self,
        provider: BaseProvider | None = None,
        token_counter: TokenCounter | None = None,
        strategy: CompressionStrategy = "summary",
        save_full_history: bool = True,
        history_file: str = ".codepilot_history.jsonl",
    ) -> None:
        self.provider = provider
        self.token_counter = token_counter or TokenCounter()
        self.strategy: CompressionStrategy = strategy
        self.save_full_history = save_full_history
        self.history_file = history_file
        # 分层压缩作为本压缩器的一种内部策略
        self._layered = LayeredCompressor()
        logger.debug(
            "压缩器已初始化",
            strategy=strategy,
            save_full_history=save_full_history,
            history_file=history_file,
        )

    async def compress(  # noqa: PLR0915
        self,
        messages: list[Message],
        preserve_recent_turns: int = 4,
        max_tokens: int = 120000,
    ) -> tuple[str, CompressionStats, dict[str, Any] | None]:
        """压缩消息历史，返回 (summary, stats, summary_message)。"""
        before_tokens = self.token_counter.count_messages(messages)

        # 分区：可压缩区 + 保留区（最后 preserve_recent_turns 轮）
        compressible, preserved = split_messages(
            messages,
            preserve_recent_turns,
            token_counter=self.token_counter,
            min_preserve_ratio=0.10,
        )

        # 没有可压缩内容时直接返回空摘要
        if not compressible:
            after_tokens = self.token_counter.count_messages(preserved)
            return (
                "",
                CompressionStats(
                    before_tokens=before_tokens,
                    after_tokens=after_tokens,
                    messages_compressed=0,
                    strategy=self.strategy,
                ),
                None,
            )

        # 先把完整历史落盘（避免压缩后丢失）
        if self.save_full_history:
            await _append_history(compressible + preserved, self.history_file)

        # 按策略压缩
        strategy = self.strategy
        if strategy == "summary":
            summary = await _compress_summary(
                compressible, self.provider, self.token_counter
            )
        elif strategy == "truncate":
            summary = _compress_truncate(compressible, self.token_counter)
        elif strategy == "hybrid":
            summary = await _compress_hybrid(
                compressible, self.provider, self.token_counter
            )
        else:
            # 未知策略回退到 truncate（理论上 Literal 类型已限制，此处为防御性编程）
            strategy = "truncate"
            summary = _compress_truncate(compressible, self.token_counter)

        # 计算压缩后 token：summary + 保留区
        summary_tokens = self.token_counter.count_text(summary) if summary else 0
        preserved_tokens = self.token_counter.count_messages(preserved)
        after_tokens = summary_tokens + preserved_tokens

        # 构造压缩摘要消息（带 _compressed 标记，防止被再次压缩）
        summary_message: dict[str, Any] | None = None
        if summary:
            summary_message = {
                "role": "assistant",
                "content": f"[Earlier conversation summary]\n{summary}",
                "_compressed": True,
            }

        stats = CompressionStats(
            before_tokens=before_tokens,
            after_tokens=after_tokens,
            messages_compressed=len(compressible),
            strategy=strategy,
        )
        logger.info(
            "压缩完成",
            strategy=strategy,
            before_tokens=before_tokens,
            after_tokens=after_tokens,
            messages_compressed=len(compressible),
        )
        return summary, stats, summary_message

    async def compress_layered(
        self,
        messages: list[dict[str, Any]],
        system_prompt: str,
        current_tokens: int,
        max_tokens: int,
    ) -> tuple[list[dict[str, Any]], CompressionStats]:
        """layered 策略入口：委托内部 LayeredCompressor 执行四层渐进压缩。

        provider 取自本压缩器（用于 Layer 2 LLM 摘要），调用方无需自行提取。
        返回 (压缩后的消息列表, 统计)。
        """
        return await self._layered.compress(
            messages=messages,
            system_prompt=system_prompt,
            current_tokens=current_tokens,
            max_tokens=max_tokens,
            provider=self.provider,
        )


__all__ = [
    "ContextCompressor",
    "CompressionStrategy",
]
