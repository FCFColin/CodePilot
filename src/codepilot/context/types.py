"""上下文模块共享类型定义。"""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass
class CompressionStats:
    """压缩统计信息。

    统一 dataclass 定义，供 ContextCompressor 和 LayeredCompressor 共用。
    """

    before_tokens: int = 0
    after_tokens: int = 0
    messages_compressed: int = 0
    strategy: str = ""
    layers_applied: list[str] = field(default_factory=list)
    messages_removed: int = 0
