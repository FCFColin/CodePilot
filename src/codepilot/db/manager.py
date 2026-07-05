from __future__ import annotations

import contextlib
import os
import sqlite3
from pathlib import Path
from typing import Any

import aiosqlite
import structlog

logger = structlog.get_logger(__name__)

_DEFAULT_DB_DIR = Path.home() / ".codepilot"
_DEFAULT_DB_PATH = _DEFAULT_DB_DIR / "data.db"

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS schema_migrations (
    domain TEXT PRIMARY KEY,
    version INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS sessions (
    session_id     TEXT PRIMARY KEY,
    start_time     TEXT NOT NULL,
    end_time       TEXT,
    workspace_root TEXT NOT NULL DEFAULT '',
    messages       TEXT NOT NULL DEFAULT '[]',
    tool_calls     TEXT NOT NULL DEFAULT '[]',
    token_usage    TEXT NOT NULL DEFAULT '{}',
    provider       TEXT NOT NULL DEFAULT '',
    model          TEXT NOT NULL DEFAULT '',
    created_at     TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sessions_start_time ON sessions(start_time DESC);

CREATE TABLE IF NOT EXISTS memories (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    text           TEXT NOT NULL,
    scope          TEXT NOT NULL DEFAULT 'project',
    workspace_root TEXT,
    created_at     TEXT NOT NULL DEFAULT (datetime('now')),
    schema_version INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_memories_scope ON memories(scope);

CREATE TABLE IF NOT EXISTS audit_logs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    timestamp   TEXT NOT NULL,
    event_type  TEXT NOT NULL,
    details     TEXT NOT NULL DEFAULT '{}',
    user        TEXT,
    result      TEXT,
    error       TEXT,
    request_id  TEXT,
    session_id  TEXT,
    trace_id    TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_timestamp ON audit_logs(timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_audit_event_type ON audit_logs(event_type);
"""


class DatabaseManager:
    def __init__(self, db_path: Path | None = None) -> None:
        self.db_path = db_path or _DEFAULT_DB_PATH
        self._conn: aiosqlite.Connection | None = None

    async def connect(self) -> None:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        with contextlib.suppress(OSError):
            os.chmod(self.db_path.parent, 0o700)
        self._conn = await aiosqlite.connect(str(self.db_path))
        self._conn.row_factory = aiosqlite.Row
        await self._conn.execute("PRAGMA journal_mode=WAL")
        await self._conn.execute("PRAGMA foreign_keys=ON")
        await self._init_schema()
        logger.debug("数据库已连接", path=str(self.db_path))

    async def _init_schema(self) -> None:
        await self._conn.executescript(SCHEMA_SQL)
        await self._conn.commit()

    async def close(self) -> None:
        if self._conn is not None:
            await self._conn.close()
            self._conn = None

    @property
    def conn(self) -> aiosqlite.Connection:
        if self._conn is None:
            raise RuntimeError("数据库未连接，请先调用 connect()")
        return self._conn

    async def execute(self, sql: str, params: Any = None) -> aiosqlite.Cursor:
        return await self.conn.execute(sql, params or [])

    async def executemany(
        self, sql: str, params: list[Any]
    ) -> aiosqlite.Cursor:
        return await self.conn.executemany(sql, params)

    async def fetchone(
        self, sql: str, params: Any = None
    ) -> aiosqlite.Row | None:
        cursor = await self.execute(sql, params)
        return await cursor.fetchone()

    async def fetchall(
        self, sql: str, params: Any = None
    ) -> list[aiosqlite.Row]:
        cursor = await self.execute(sql, params)
        return await cursor.fetchall()

    async def commit(self) -> None:
        await self.conn.commit()

    def get_sync_conn(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path))
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA foreign_keys=ON")
        return conn

    async def __aenter__(self) -> DatabaseManager:
        await self.connect()
        return self

    async def __aexit__(self, *args: Any) -> None:
        await self.close()


__all__ = ["DatabaseManager"]
