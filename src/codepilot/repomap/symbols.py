"""RepoMap 符号定义。"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass
class Symbol:
    """提取到的符号信息。"""

    name: str
    kind: str  # "class" | "def"
    line: int
    signature: str = ""


__all__ = ["Symbol"]
