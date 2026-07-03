"""上下文压缩逻辑。

将 ContextManager 中的压缩触发与执行逻辑提取为独立函数，
便于单独测试和复用。
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import structlog

from codepilot.config import ContextConfig
from codepilot.context._messages import MessageStore
from codepilot.context.types import CompressionStats
from codepilot.context.utils import split_messages
from codepilot.providers.base import Message

logger = structlog.get_logger(__name__)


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


def _truncate_fallback(
    compressible: list[Message],
    token_counter: Any,
) -> tuple[str, CompressionStats, dict[str, Any] | None]:
    """compressor 为 None 时的内联 truncate 策略。"""
    n_messages = len(compressible)
    tokens = token_counter.count_messages(compressible)
    summary = (
        f"[Earlier conversation truncated: {n_messages} messages, {tokens} tokens]"
    )
    stats = CompressionStats(
        before_tokens=tokens,
        after_tokens=token_counter.count_text(summary),
        messages_compressed=n_messages,
        strategy="truncate",
    )
    return summary, stats, None


async def _run_default_compress(
    messages_snapshot: list[Message],
    preserve_turns: int,
    max_tokens: int,
    before_tokens: int,
    existing_summary: str,
    compressor: Any,
    token_counter: Any,
) -> _CompressResult | None:
    """执行默认压缩策略（不持锁）。"""
    compressible, preserved = split_messages(messages_snapshot, preserve_turns)

    if not compressible:
        return None

    if compressor is not None:
        summary, stats, summary_message = await compressor.compress(
            messages_snapshot,
            preserve_recent_turns=preserve_turns,
            max_tokens=max_tokens,
        )
    else:
        summary, stats, summary_message = _truncate_fallback(
            compressible, token_counter
        )

    return _CompressResult(
        new_messages=preserved,
        summary_text=summary,
        stats=stats,
    )


def _get_layered_compressor(compressor: Any, fallback_compressor: Any) -> Any:
    """获取 LayeredCompressor 实例（懒创建）。"""
    if compressor is not None and hasattr(compressor, "_layered"):
        return compressor._layered
    if fallback_compressor is not None and hasattr(fallback_compressor, "_layered"):
        return fallback_compressor._layered
    from codepilot.context.layered_compressor import LayeredCompressor

    return LayeredCompressor()


async def _run_layered_compress(
    messages_snapshot: list[Message],
    system_prompt: str,
    before_tokens: int,
    max_tokens: int,
    compressor: Any,
    fallback_compressor: Any,
) -> _CompressResult | None:
    """执行分层压缩策略（不持锁）。"""
    if not messages_snapshot:
        return None

    dict_messages = [{"role": m.role, "content": m.content} for m in messages_snapshot]

    layered = _get_layered_compressor(compressor, fallback_compressor)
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

    summary_parts = [m.get("content", "") for m in compressed if m.get("_compressed")]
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


async def _maybe_compress_internal(
    *,
    force: bool,
    store: MessageStore,
    config: ContextConfig,
    get_compressed_summary: Callable[[], str],
    set_compressed_summary: Callable[[str], None],
    compressor: Any,
    fallback_compressor: Any,
    token_counter: Any,
    system_prompt: str,
    recalculate_tokens: Callable[[], None],
    get_compression_count: Callable[[], int],
    set_compression_count: Callable[[int], None],
) -> CompressionStats | None:
    """压缩内部实现（两阶段锁策略）。"""
    snapshot = await _phase1_snapshot(store, config, force, get_compressed_summary)
    if snapshot is None:
        return None
    if isinstance(snapshot, CompressionStats):
        return snapshot

    (
        before_tokens, messages_snapshot, snapshot_len,
        is_layered, preserve_turns, original_preserve,
        max_tokens, existing_summary,
    ) = snapshot

    result = await (
        _run_layered_compress(
            messages_snapshot, system_prompt, before_tokens,
            max_tokens, compressor, fallback_compressor,
        )
        if is_layered
        else _run_default_compress(
            messages_snapshot, preserve_turns, max_tokens,
            before_tokens, existing_summary, compressor, token_counter,
        )
    )

    if result is None:
        async with store._lock:
            config.preserve_recent_turns = original_preserve
        return CompressionStats(
            before_tokens=before_tokens,
            after_tokens=before_tokens,
            messages_compressed=0,
            strategy="none",
        )

    return await _phase3_merge(
        store, config, result, original_preserve, snapshot_len,
        before_tokens, existing_summary, is_layered,
        set_compressed_summary, recalculate_tokens,
        get_compression_count, set_compression_count,
    )


async def _phase1_snapshot(store, config, force, get_compressed_summary):
    """Phase 1: 持锁，检查阈值，快照消息。"""
    async with store._lock:
        if config.max_tokens <= 0:
            return None

        if not force:
            usage_ratio = store.total_tokens / config.max_tokens
            if usage_ratio < config.compression_threshold:
                return None
        else:
            usage_ratio = (
                store.total_tokens / config.max_tokens if config.max_tokens > 0 else 0.0
            )

        original_preserve = config.preserve_recent_turns
        if usage_ratio >= config.critical_threshold:
            config.preserve_recent_turns = max(1, original_preserve // 2)

        if not store.messages:
            config.preserve_recent_turns = original_preserve
            return CompressionStats(
                before_tokens=store.total_tokens, after_tokens=store.total_tokens,
                messages_compressed=0, strategy="none",
            )

        return (
            store.total_tokens, list(store.messages), len(store.messages),
            config.compression_strategy == "layered",
            config.preserve_recent_turns, original_preserve,
            config.max_tokens, get_compressed_summary(),
        )


async def _phase3_merge(
    store, config, result, original_preserve, snapshot_len,
    before_tokens, existing_summary, is_layered,
    set_compressed_summary, recalculate_tokens,
    get_compression_count, set_compression_count,
):
    """Phase 3: 重新持锁，合并结果。"""
    async with store._lock:
        config.preserve_recent_turns = original_preserve
        new_messages = (
            store.messages[snapshot_len:] if len(store.messages) > snapshot_len else []
        )
        store.messages = result.new_messages + new_messages

        if result.summary_text:
            set_compressed_summary(
                existing_summary + "\n\n" + result.summary_text
                if existing_summary
                else result.summary_text
            )

        recalculate_tokens()
        set_compression_count(get_compression_count() + 1)
        result.stats.before_tokens = before_tokens
        result.stats.after_tokens = store.total_tokens
        return result.stats
