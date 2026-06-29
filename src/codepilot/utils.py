"""通用工具函数。

注意：本文件仅放置无法归类到具体领域模块的通用函数。
新增函数应优先考虑放入对应的领域模块（如 fs_utils、decorators 等），
避免本文件退化为"垃圾抽屉"。"""

from __future__ import annotations

import contextlib
import os
import tempfile
import warnings
from collections.abc import Callable
from functools import wraps
from pathlib import Path
from typing import Any


def atomic_write(
    file_path: str | Path,
    content: str,
    encoding: str = "utf-8",
) -> None:
    """原子写入文件：先写临时文件，再 rename 替换。

    通过 tempfile.mkstemp + os.replace 实现原子写入，确保进程崩溃时
    不会留下损坏的文件（要么是旧版本，要么是新版本，不会出现半写状态）。

    Args:
        file_path: 目标文件路径。
        content: 要写入的内容。
        encoding: 文件编码，默认 utf-8。

    Raises:
        OSError: 写入失败时抛出。
    """
    file_path = str(file_path)
    parent = os.path.dirname(file_path)
    if parent and not os.path.isdir(parent):
        os.makedirs(parent, exist_ok=True)
    fd, tmp_path = tempfile.mkstemp(suffix=".tmp", dir=parent)
    try:
        with os.fdopen(fd, "w", encoding=encoding) as f:
            f.write(content)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_path, file_path)
    except BaseException:
        # 清理临时文件
        with contextlib.suppress(OSError):
            os.unlink(tmp_path)
        raise


def deprecated(
    since: str, removal: str, alternative: str = ""
) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
    """标记函数/方法为已废弃。

    Args:
        since: 废弃起始版本。
        removal: 计划移除版本。
        alternative: 推荐替代方案。
    """

    def decorator(func: Callable[..., Any]) -> Callable[..., Any]:
        @wraps(func)
        def wrapper(*args: Any, **kwargs: Any) -> Any:
            msg = f"{func.__name__} 自 {since} 起废弃，将在 {removal} 移除"
            if alternative:
                msg += f"，请使用 {alternative}"
            warnings.warn(msg, DeprecationWarning, stacklevel=2)
            return func(*args, **kwargs)

        return wrapper

    return decorator


__all__ = ["atomic_write", "deprecated"]
