"""上下文管理子包。

导出 TokenCounter、ContextManager、ContextCompressor 及相关类型。
"""

from codepilot.context.compressor import (
    CompressionStrategy,
    ContextCompressor,
)
from codepilot.context.manager import ContextManager, ContextStats
from codepilot.context.providers import (
    ContextProvider,
    ContextProviderRegistry,
    SystemContext,
)
from codepilot.context.token_counter import TokenCounter
from codepilot.context.types import CompressionStats
from codepilot.context.utils import split_messages

__all__ = [
    "TokenCounter",
    "ContextManager",
    "ContextStats",
    "ContextCompressor",
    "CompressionStats",
    "CompressionStrategy",
    "split_messages",
    "ContextProvider",
    "ContextProviderRegistry",
    "SystemContext",
]
