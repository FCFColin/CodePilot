"""会话持久化存储。

将 SessionRecord 序列化为 JSON 文件存储到本地目录，支持保存、加载、列举、
获取最近会话。目录权限 0o700，文件以 session_id 命名。

注意：SessionRecord 中不存储 API Key（SecretStr.get_secret_value() 不得出现
在序列化路径上）。
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
import re
from pathlib import Path
from typing import Any, TypedDict

import structlog
from filelock import FileLock

from codepilot_foundation.exceptions import CodePilotError
from codepilot_foundation.migrations import SESSION_MIGRATIONS, migrate
from codepilot_foundation.utils import atomic_write

logger = structlog.get_logger(__name__)

# 默认会话存储目录（惰性初始化，避免模块导入时受 monkeypatch 影响）
_DEFAULT_SESSIONS_DIR: Path | None = None


def _get_default_sessions_dir() -> Path:
    global _DEFAULT_SESSIONS_DIR
    if _DEFAULT_SESSIONS_DIR is None:
        _DEFAULT_SESSIONS_DIR = Path.home() / ".codepilot" / "sessions"
    return _DEFAULT_SESSIONS_DIR


# session_id 合法字符正则：仅允许字母、数字、连字符、下划线
_SESSION_ID_PATTERN = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9\-_]*$")


def _validate_session_id(session_id: str) -> None:
    """校验 session_id 是否安全（拒绝路径遍历尝试）。

    Args:
        session_id: 会话 ID。

    Raises:
        SessionError: session_id 含非法字符或路径分隔符时抛出。
    """
    if not session_id or not _SESSION_ID_PATTERN.match(session_id):
        raise SessionError(
            f"invalid session_id: {session_id!r} "
            "(only alphanumeric characters and hyphens are allowed)"
        )


class SessionError(CodePilotError):
    """会话相关错误。"""


class SessionRecord(TypedDict):
    """会话记录结构。

    Attributes:
        session_id: 会话唯一标识（uuid4 前 8 位 + 时间戳）。
        start_time: 会话开始时间（ISO 8601）。
        end_time: 会话结束时间（ISO 8601），未结束时为 None。
        workspace_root: 工作区根目录。
        messages: 对话消息列表（每条含 role/content）。
        tool_calls: 工具调用记录列表（含 tool_name/arguments/result/
            duration_ms/timestamp）。
        token_usage: token 用量统计（含 input_tokens/output_tokens/total）。
        provider: LLM provider 名称。
        model: 模型名称。
    """

    session_id: str
    start_time: str
    end_time: str | None
    workspace_root: str
    messages: list[dict[str, Any]]
    tool_calls: list[dict[str, Any]]
    token_usage: dict[str, Any]
    provider: str
    model: str
    schema_version: int


class SessionStorage:
    """会话持久化存储。

    将 SessionRecord 序列化为 JSON 文件存储到 sessions_dir 目录。
    目录权限 0o700，文件以 {session_id}.json 命名。
    """

    def __init__(
        self,
        sessions_dir: Path | None = None,
    ) -> None:
        """初始化存储，自动创建目录（权限 0o700）。

        Args:
            sessions_dir: 会话文件存储目录。None 时使用默认路径。
        """
        self.sessions_dir = sessions_dir or _get_default_sessions_dir()
        self._ensure_dir()

    def _ensure_dir(self) -> None:
        """确保目录存在且权限为 0o700。"""
        self.sessions_dir.mkdir(parents=True, exist_ok=True)
        # 设置目录权限为 0o700（Unix 有效，Windows 上为 no-op）
        with contextlib.suppress(OSError):
            os.chmod(self.sessions_dir, 0o700)

    async def save(self, record: SessionRecord) -> Path:
        """将 record 序列化为 JSON 原子写入文件，返回文件路径。

        使用 tempfile + os.replace 实现原子写入，确保进程崩溃时不会留下
        损坏的文件。写入失败时抛出 OSError，调用方可据此感知失败。

        FileLock 是同步阻塞锁，通过 asyncio.to_thread 在独立线程中执行，
        避免阻塞事件循环。写入后设置文件权限为 0o600（仅所有者可读写）。

        Args:
            record: 会话记录。

        Returns:
            写入的文件路径。

        Raises:
            OSError: 写入失败时抛出。
            SessionError: session_id 非法时抛出。
        """
        _validate_session_id(record["session_id"])
        file_path = self.sessions_dir / f"{record['session_id']}.json"
        content = json.dumps(record, ensure_ascii=False, indent=2)
        lock_path = str(file_path) + ".lock"

        def _save() -> None:
            with FileLock(lock_path):
                atomic_write(file_path, content)
                # H-08: 设置文件权限为 0o600（仅所有者可读写）
                with contextlib.suppress(OSError):
                    os.chmod(file_path, 0o600)

        await asyncio.to_thread(_save)
        # 检查文件大小：超过 50MB 记录警告
        file_size = file_path.stat().st_size
        if file_size > 50 * 1024 * 1024:
            logger.warning(
                "会话文件超过 50MB",
                session_id=record["session_id"],
                file_size_mb=round(file_size / (1024 * 1024), 2),
                path=str(file_path),
            )
        logger.debug(
            "会话已保存",
            session_id=record["session_id"],
            path=str(file_path),
        )
        return file_path

    async def load(self, session_id: str) -> SessionRecord:
        """读取并反序列化会话记录。

        FileLock 是同步阻塞锁，通过 asyncio.to_thread 在独立线程中执行，
        避免阻塞事件循环。

        Args:
            session_id: 会话 ID。

        Returns:
            会话记录。

        Raises:
            SessionError: 文件不存在或 session_id 非法时抛出。
        """
        _validate_session_id(session_id)
        file_path = self.sessions_dir / f"{session_id}.json"
        if not file_path.exists():
            raise SessionError(f"会话不存在: {session_id}")
        lock_path = str(file_path) + ".lock"

        def _load() -> str:
            with FileLock(lock_path):
                return file_path.read_text(encoding="utf-8")

        content = await asyncio.to_thread(_load)
        record: dict[str, Any] = json.loads(content)
        # v0 → v1 迁移：缺少 schema_version 时自动补全
        record = migrate(record, SESSION_MIGRATIONS)
        return record  # type: ignore[return-value]  # TypedDict is structurally compatible

    async def list_sessions(self, limit: int = 20) -> list[SessionRecord]:
        """列出最近 limit 个会话，按 start_time 降序排列。

        通过 asyncio.to_thread 在独立线程中执行文件 I/O，避免阻塞事件循环。

        Args:
            limit: 最多返回的会话数。

        Returns:
            会话记录列表（按 start_time 降序）。
        """

        def _list() -> list[SessionRecord]:
            if not self.sessions_dir.exists():
                return []
            records: list[SessionRecord] = []
            for json_file in self.sessions_dir.glob("*.json"):
                try:
                    content = json_file.read_text(encoding="utf-8")
                    record: SessionRecord = json.loads(content)
                    records.append(record)
                except (OSError, json.JSONDecodeError) as e:
                    logger.warning(
                        "跳过无法读取的会话文件",
                        path=str(json_file),
                        error=str(e),
                    )
            records.sort(key=lambda r: r.get("start_time", ""), reverse=True)
            return records[:limit]

        return await asyncio.to_thread(_list)

    async def get_latest(self) -> SessionRecord | None:
        """返回最近一个会话，无则返回 None。"""
        records = await self.list_sessions(limit=1)
        return records[0] if records else None

    def cleanup_old_sessions(  # noqa: PLR0915
        self,
        max_age_days: int = 30,
        max_count: int = 100,
    ) -> int:
        """T21：数据保留策略——清理过期或超量会话文件。

        设计理由：定期清理过期或超量数据，防止本地存储无限增长。

        Args:
            max_age_days: 最大保留天数，超过此天数的会话删除。
            max_count: 最大保留会话数，超出时按时间升序删除最旧的。

        Returns:
            删除的会话文件数量。
        """
        import time

        if not self.sessions_dir.exists():
            return 0

        now = time.time()
        max_age_seconds = max_age_days * 86400
        deleted_count = 0

        # 收集所有会话文件及其修改时间
        session_files: list[tuple[float, Path]] = []
        for json_file in self.sessions_dir.glob("*.json"):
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


__all__ = ["SessionError", "SessionRecord", "SessionStorage"]
