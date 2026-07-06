from __future__ import annotations

import asyncio
import contextlib
import json
import os
import sqlite3
import time
from pathlib import Path

import structlog
from codepilot_foundation.migrations import SESSION_MIGRATIONS, migrate
from codepilot_foundation.utils import atomic_write
from filelock import FileLock

from codepilot.db.manager import DatabaseManager
from codepilot.db.repositories.session_repo import SessionRepository, _parse_time
from codepilot.session._cleanup import (
    cleanup_old_sessions as _cleanup_old_sessions_file,
)
from codepilot.session._record import (
    SessionError,
    SessionRecord,
    _validate_session_id,
)

logger = structlog.get_logger(__name__)


class SessionStorage:
    def __init__(
        self,
        db: DatabaseManager | None = None,
        sessions_dir: Path | None = None,
    ) -> None:
        self._db = db
        self._repo = SessionRepository(db) if db is not None else None
        self._sync_conn: sqlite3.Connection | None = None
        if db is not None:
            self._sync_conn = db.get_sync_conn()
        self._sessions_dir = sessions_dir or (
            Path.home() / ".codepilot" / "sessions" if db is None else None
        )
        if self._sessions_dir is not None:
            self._sessions_dir.mkdir(parents=True, exist_ok=True)

    def set_db(self, db: DatabaseManager) -> None:
        self._db = db
        self._repo = SessionRepository(db)
        self._sync_conn = db.get_sync_conn()

    def _ensure_dir(self) -> None:
        self._sessions_dir.mkdir(parents=True, exist_ok=True)
        with contextlib.suppress(OSError):
            os.chmod(self._sessions_dir, 0o700)

    async def save(self, record: SessionRecord) -> Path | None:
        _validate_session_id(record["session_id"])
        if self._repo is not None:
            await self._repo.save(record)
            file_size = len(json.dumps(record, ensure_ascii=False))
            if file_size > 50 * 1024 * 1024:
                logger.warning(
                    "会话超过 50MB",
                    session_id=record["session_id"],
                    file_size_mb=round(file_size / (1024 * 1024), 2),
                )
            logger.debug("会话已保存", session_id=record["session_id"])
            return None
        file_path = self._sessions_dir / f"{record['session_id']}.json"
        content = json.dumps(record, ensure_ascii=False, indent=2)
        lock_path = str(file_path) + ".lock"

        def _save() -> None:
            with FileLock(lock_path):
                atomic_write(file_path, content)
                with contextlib.suppress(OSError):
                    os.chmod(file_path, 0o600)

        await asyncio.to_thread(_save)
        file_size = file_path.stat().st_size
        if file_size > 50 * 1024 * 1024:
            logger.warning(
                "会话文件超过 50MB",
                session_id=record["session_id"],
                file_size_mb=round(file_size / (1024 * 1024), 2),
            )
        logger.debug("会话已保存", session_id=record["session_id"])
        return file_path

    async def load(self, session_id: str) -> SessionRecord:
        _validate_session_id(session_id)
        if self._repo is not None:
            record = await self._repo.load(session_id)
            if record is None:
                raise SessionError(f"会话不存在: {session_id}")
            record = migrate(dict(record), SESSION_MIGRATIONS)
            return record
        file_path = self._sessions_dir / f"{session_id}.json"
        if not file_path.exists():
            raise SessionError(f"会话不存在: {session_id}")
        lock_path = str(file_path) + ".lock"

        def _load() -> str:
            with FileLock(lock_path):
                return file_path.read_text(encoding="utf-8")

        content = await asyncio.to_thread(_load)
        record = json.loads(content)
        record = migrate(record, SESSION_MIGRATIONS)
        return record

    async def list_sessions(self, limit: int = 20) -> list[SessionRecord]:
        if self._repo is not None:
            return await self._repo.list_sessions(limit)

        def _list() -> list[SessionRecord]:
            if not self._sessions_dir or not self._sessions_dir.exists():
                return []
            records: list[SessionRecord] = []
            for json_file in self._sessions_dir.glob("*.json"):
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
        if self._repo is not None:
            return await self._repo.get_latest()
        records = await self.list_sessions(limit=1)
        return records[0] if records else None

    def cleanup_old_sessions(
        self,
        max_age_days: int = 30,
        max_count: int = 100,
    ) -> int:
        if self._sync_conn is not None:
            return _cleanup_old_sessions_db(self._sync_conn, max_age_days, max_count)
        return _cleanup_old_sessions_file(self._sessions_dir, max_age_days, max_count)


def _cleanup_old_sessions_db(
    conn: sqlite3.Connection,
    max_age_days: int = 30,
    max_count: int = 100,
) -> int:
    now = time.time()
    max_age_seconds = max_age_days * 86400
    cutoff = now - max_age_seconds

    cursor = conn.execute(
        "SELECT session_id, start_time FROM sessions ORDER BY start_time DESC"
    )
    all_rows = cursor.fetchall()
    deleted = 0
    for idx, row in enumerate(all_rows):
        should_delete = False
        try:
            row_time = _parse_time(row["start_time"])
            if row_time < cutoff:
                should_delete = True
        except (ValueError, TypeError):
            should_delete = True
        if idx >= max_count:
            should_delete = True
        if should_delete:
            conn.execute(
                "DELETE FROM sessions WHERE session_id = ?", (row["session_id"],)
            )
            deleted += 1
    if deleted:
        conn.commit()
    return deleted


__all__ = ["SessionError", "SessionRecord", "SessionStorage"]
