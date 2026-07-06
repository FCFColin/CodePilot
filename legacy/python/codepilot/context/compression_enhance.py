"""压缩系统增强。

P1-9: 增强 4 策略压缩系统，添加：
- auto/manual 压缩模式（cline 的 ContextCompactionMode）
- findLatestSummaryIndex（避免重复压缩）
- LONG_CONVERSATION_TARGET_RATIO（长对话更激进压缩比率）
- 压缩遥测（cline 的 TelemetryCompactionStrategy）
- Pre/PostCompact Hook 集成点（langcli）

不采用 langcli 的 6 种策略（过于复杂），保持 4 种策略 + 增强。
"""

from __future__ import annotations

import time
from dataclasses import dataclass, field
from enum import Enum
from typing import Any

import structlog

logger = structlog.get_logger(__name__)


# ============================================================================
# 压缩模式
# ============================================================================


class CompressionMode(str, Enum):
    """压缩触发模式（参考 cline 的 ContextCompactionMode）。

    - AUTO: 自动触发（当 token 用量超过阈值时自动压缩）
    - MANUAL: 手动触发（仅用户通过 /compact 命令触发）
    - DISABLED: 禁用压缩
    """

    AUTO = "auto"
    MANUAL = "manual"
    DISABLED = "disabled"


# ============================================================================
# 常量
# ============================================================================

# 长对话目标压缩比率（cline: LONG_CONVERSATION_TARGET_RATIO = 0.5）
# 当对话长度超过 2 倍 max_tokens 时，使用此比率进行更激进的压缩
LONG_CONVERSATION_TARGET_RATIO: float = 0.5

# 长对话阈值倍数（对话长度超过此倍数的 max_tokens 时视为长对话）
LONG_CONVERSATION_THRESHOLD_MULTIPLIER: int = 2


# ============================================================================
# 压缩遥测
# ============================================================================


@dataclass
class CompressionTelemetry:
    """压缩遥测数据（参考 cline 的 TelemetryCompactionStrategy）。

    记录压缩事件的统计信息，用于可观测性和性能分析。
    """

    total_compactions: int = 0
    total_tokens_before: int = 0
    total_tokens_after: int = 0
    total_time_ms: float = 0.0
    skipped_compactions: int = 0
    last_compaction_at: float = 0.0
    compaction_history: list[dict[str, Any]] = field(default_factory=list)

    def record_compaction(
        self,
        tokens_before: int,
        tokens_after: int,
        duration_ms: float,
        strategy: str,
        mode: str = "auto",
    ) -> None:
        """记录一次压缩事件。"""
        self.total_compactions += 1
        self.total_tokens_before += tokens_before
        self.total_tokens_after += tokens_after
        self.total_time_ms += duration_ms
        self.last_compaction_at = time.monotonic()

        self.compaction_history.append({
            "tokens_before": tokens_before,
            "tokens_after": tokens_after,
            "reduction_pct": (
                (tokens_before - tokens_after) / tokens_before * 100
                if tokens_before > 0
                else 0
            ),
            "duration_ms": duration_ms,
            "strategy": strategy,
            "mode": mode,
            "timestamp": time.time(),
        })

        logger.info(
            "压缩遥测：压缩执行",
            tokens_before=tokens_before,
            tokens_after=tokens_after,
            reduction_pct=(
                (tokens_before - tokens_after) / tokens_before * 100
                if tokens_before > 0
                else 0
            ),
            duration_ms=duration_ms,
            strategy=strategy,
            mode=mode,
        )

    def record_skip(self, reason: str) -> None:
        """记录一次跳过压缩事件。"""
        self.skipped_compactions += 1
        logger.debug("压缩遥测：压缩跳过", reason=reason)

    def get_summary(self) -> dict[str, Any]:
        """获取遥测摘要。"""
        avg_reduction = (
            (self.total_tokens_before - self.total_tokens_after)
            / self.total_tokens_before
            * 100
            if self.total_tokens_before > 0
            else 0
        )
        return {
            "total_compactions": self.total_compactions,
            "skipped_compactions": self.skipped_compactions,
            "total_tokens_before": self.total_tokens_before,
            "total_tokens_after": self.total_tokens_after,
            "avg_reduction_pct": round(avg_reduction, 1),
            "total_time_ms": round(self.total_time_ms, 1),
            "last_compaction_at": self.last_compaction_at,
        }


# ============================================================================
# 辅助函数
# ============================================================================


def find_latest_summary_index(messages: list[dict[str, Any]]) -> int | None:
    """查找消息历史中最近的摘要消息索引（参考 cline 的 findLatestSummaryIndex）。

    避免对已经压缩过的内容重复压缩。
    摘要消息通常以特定标记开头（如 "[摘要]" 或 "[Summary]"）。

    Args:
        messages: 消息列表。

    Returns:
        最近摘要消息的索引，无摘要时返回 None。
    """
    summary_markers = (
        "[摘要]",
        "[Summary]",
        "[压缩摘要]",
        "[Context Summary]",
        "## Context Summary",
    )

    for i in range(len(messages) - 1, -1, -1):
        msg = messages[i]
        content = ""
        if isinstance(msg, dict):
            content = str(msg.get("content", ""))
        elif hasattr(msg, "content"):
            content = str(msg.content)

        for marker in summary_markers:
            if marker in content:
                return i

    return None


def is_long_conversation(
    current_tokens: int,
    max_tokens: int,
) -> bool:
    """判断是否为长对话（参考 cline 的长对话检测）。

    当当前 token 数超过 max_tokens 的 LONG_CONVERSATION_THRESHOLD_MULTIPLIER 倍时，
    视为长对话，应使用更激进的压缩比率。

    Args:
        current_tokens: 当前 token 数。
        max_tokens: 最大 token 数。

    Returns:
        True 如果是长对话。
    """
    return current_tokens > max_tokens * LONG_CONVERSATION_THRESHOLD_MULTIPLIER


def get_target_ratio(
    current_tokens: int,
    max_tokens: int,
    default_ratio: float = 0.7,
) -> float:
    """获取目标压缩比率。

    长对话使用更激进的压缩比率（LONG_CONVERSATION_TARGET_RATIO），
    普通对话使用默认比率。

    Args:
        current_tokens: 当前 token 数。
        max_tokens: 最大 token 数。
        default_ratio: 默认压缩比率（压缩后 token 数占 max_tokens 的比例）。

    Returns:
        目标压缩比率。
    """
    if is_long_conversation(current_tokens, max_tokens):
        logger.info(
            "长对话检测，使用激进压缩比率",
            current_tokens=current_tokens,
            max_tokens=max_tokens,
            ratio=LONG_CONVERSATION_TARGET_RATIO,
        )
        return LONG_CONVERSATION_TARGET_RATIO
    return default_ratio


# ============================================================================
# Pre/PostCompact Hook 集成（参考 langcli）
# ============================================================================


async def execute_pre_compact_hooks(
    hook_registry: Any | None,
    context: dict[str, Any],
) -> dict[str, Any]:
    """执行压缩前 Hook（参考 langcli 的 executePreCompactHooks）。

    Args:
        hook_registry: Hook 注册表（可为 None）。
        context: 压缩上下文（含 messages、tokens_before 等）。

    Returns:
        可能被修改的上下文。
    """
    if hook_registry is None:
        return context

    try:
        from codepilot.hooks.registry import HookEvent

        results = await hook_registry.trigger(
            HookEvent.PRE_COMPACT, context
        )
        # 检查是否有 Hook 修改了上下文
        for result in results:
            if isinstance(result, dict) and result.get("context_modification"):
                context.update(result["context_modification"])
    except Exception as e:
        logger.warning("PreCompact Hook 执行失败", error=str(e))

    return context


async def execute_post_compact_hooks(
    hook_registry: Any | None,
    context: dict[str, Any],
) -> None:
    """执行压缩后 Hook（参考 langcli 的 executePostCompactHooks）。

    Args:
        hook_registry: Hook 注册表（可为 None）。
        context: 压缩上下文（含 summary、tokens_after 等）。
    """
    if hook_registry is None:
        return

    try:
        from codepilot.hooks.registry import HookEvent

        await hook_registry.trigger(
            HookEvent.POST_COMPACT, context
        )
    except Exception as e:
        logger.warning("PostCompact Hook 执行失败", error=str(e))


__all__ = [
    "CompressionMode",
    "CompressionTelemetry",
    "LONG_CONVERSATION_TARGET_RATIO",
    "LONG_CONVERSATION_THRESHOLD_MULTIPLIER",
    "execute_post_compact_hooks",
    "execute_pre_compact_hooks",
    "find_latest_summary_index",
    "get_target_ratio",
    "is_long_conversation",
]
