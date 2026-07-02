"""RepoMap SQLite 缓存。

以「文件路径 + mtime」为键缓存解析结果，避免重复解析。
"""

from __future__ import annotations

import contextlib
import json
import sqlite3
from dataclasses import asdict
from pathlib import Path
from typing import Any

import structlog

from codepilot.repomap.symbols import Symbol

logger = structlog.get_logger(__name__)


class RepoCache:
    """RepoMap SQLite 缓存。"""

    def __init__(self, cache_db: Path) -> None:
        self.cache_db = cache_db
        self._conn: sqlite3.Connection | None = None
        self._init_db()

    def _init_db(self) -> None:
        """初始化 SQLite 缓存数据库（失败静默）。"""
        try:
            self.cache_db.parent.mkdir(parents=True, exist_ok=True)
            self._conn = sqlite3.connect(str(self.cache_db))
            self._conn.execute(
                "CREATE TABLE IF NOT EXISTS symbols ("
                "key TEXT PRIMARY KEY, value TEXT NOT NULL)"
            )
            self._conn.commit()
        except Exception as e:
            logger.debug("repomap 缓存初始化失败", error=str(e))
            self._conn = None

    def get(self, key: str) -> list[Symbol] | None:
        """从缓存读取符号列表。"""
        if self._conn is None:
            return None
        try:
            cursor = self._conn.execute(
                "SELECT value FROM symbols WHERE key = ?", (key,)
            )
            row = cursor.fetchone()
            if row is None:
                return None
            data = json.loads(row[0])
            return [Symbol(**item) for item in data]
        except Exception as e:
            logger.debug("缓存读取失败", error=str(e))
            return None

    def put(self, key: str, symbols: list[Symbol]) -> None:
        """写入缓存。"""
        if self._conn is None:
            return
        try:
            payload = json.dumps([asdict(s) for s in symbols])
            self._conn.execute(
                "INSERT OR REPLACE INTO symbols (key, value) VALUES (?, ?)",
                (key, payload),
            )
            self._conn.commit()
        except Exception as e:
            logger.debug("缓存写入失败", error=str(e))

    def close(self) -> None:
        """关闭缓存连接。"""
        if self._conn is not None:
            with contextlib.suppress(Exception):
                self._conn.close()
            self._conn = None

    def __enter__(self) -> RepoCache:
        return self

    def __exit__(self, *args: Any) -> None:
        self.close()


__all__ = ["RepoCache"]
