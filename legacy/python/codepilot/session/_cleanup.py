"""数据保留策略——清理过期或超量会话文件。

T21 实现：按文件修改时间和数量上限清理本地会话文件。
"""

from __future__ import annotations

import time
from pathlib import Path

import structlog

logger = structlog.get_logger(__name__)


def cleanup_old_sessions(  # noqa: PLR0915
    sessions_dir: Path,
    max_age_days: int = 30,
    max_count: int = 100,
) -> int:
    """T21：数据保留策略——清理过期或超量会话文件。

    设计理由：定期清理过期或超量数据，防止本地存储无限增长。

    Args:
        sessions_dir: 会话文件存储目录。
        max_age_days: 最大保留天数，超过此天数的会话删除。
        max_count: 最大保留会话数，超出时按时间升序删除最旧的。

    Returns:
        删除的会话文件数量。
    """
    if not sessions_dir.exists():
        return 0

    now = time.time()
    max_age_seconds = max_age_days * 86400
    deleted_count = 0

    # 收集所有会话文件及其修改时间
    session_files: list[tuple[float, Path]] = []
    for json_file in sessions_dir.glob("*.json"):
        try:
            mtime = json_file.stat().st_mtime
            session_files.append((mtime, json_file))
        except OSError:
            continue

    # 按修改时间降序排列（最新在前）
    session_files.sort(reverse=True)

    for idx, (mtime, file_path) in enumerate(session_files):
        should_delete = False

        # 检查年龄
        if (now - mtime) > max_age_seconds:
            should_delete = True

        # 检查数量上限（保留最新的 max_count 个）
        if idx >= max_count:
            should_delete = True

        if should_delete:
            try:
                file_path.unlink()
                deleted_count += 1
                logger.info(
                    "已清理过期会话文件",
                    path=str(file_path),
                    age_days=round((now - mtime) / 86400, 1),
                )
            except OSError as e:
                logger.warning(
                    "清理会话文件失败",
                    path=str(file_path),
                    error=str(e),
                )

    if deleted_count:
        logger.info(
            "数据保留策略执行完成",
            deleted=deleted_count,
            remaining=len(session_files) - deleted_count,
        )

    return deleted_count
