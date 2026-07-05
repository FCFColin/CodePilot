from __future__ import annotations

from typing import Any

import structlog

from codepilot.db.manager import DatabaseManager

logger = structlog.get_logger(__name__)

_SQL_LIST_BY_SCOPE = (
    "SELECT * FROM memories WHERE scope = ? AND workspace_root = ? ORDER BY id"
)
_SQL_LIST_BY_SCOPE_GLOBAL = (
    "SELECT * FROM memories WHERE scope = ? AND workspace_root IS NULL ORDER BY id"
)
_SQL_INSERT = (
    "INSERT INTO memories (text, scope, workspace_root, schema_version)"
    " VALUES (?, ?, ?, ?)"
)
_SQL_COUNT = (
    "SELECT COUNT(*) AS cnt FROM memories"
    " WHERE scope = ? AND workspace_root = ?"
)
_SQL_COUNT_GLOBAL = (
    "SELECT COUNT(*) AS cnt FROM memories"
    " WHERE scope = ? AND workspace_root IS NULL"
)


class MemoryRepository:
    def __init__(self, db: DatabaseManager) -> None:
        self.db = db

    async def list_by_scope(
        self, scope: str, workspace_root: str | None = None
    ) -> list[dict[str, Any]]:
        if workspace_root is not None:
            rows = await self.db.fetchall(
                _SQL_LIST_BY_SCOPE,
                (scope, workspace_root),
            )
        else:
            rows = await self.db.fetchall(
                _SQL_LIST_BY_SCOPE_GLOBAL,
                (scope,),
            )
        return [dict(row) for row in rows]

    async def add(
        self,
        text: str,
        scope: str,
        workspace_root: str | None = None,
        schema_version: int = 1,
    ) -> int:
        cursor = await self.db.execute(
            _SQL_INSERT,
            (text, scope, workspace_root, schema_version),
        )
        await self.db.commit()
        return cursor.lastrowid

    async def delete(self, id: int) -> bool:
        cursor = await self.db.execute(
            "DELETE FROM memories WHERE id = ?", (id,)
        )
        await self.db.commit()
        return cursor.rowcount > 0

    async def delete_all_by_scope(
        self, scope: str, workspace_root: str | None = None
    ) -> int:
        if workspace_root is not None:
            cursor = await self.db.execute(
                "DELETE FROM memories WHERE scope = ? AND workspace_root = ?",
                (scope, workspace_root),
            )
        else:
            cursor = await self.db.execute(
                "DELETE FROM memories WHERE scope = ? AND workspace_root IS NULL",
                (scope,),
            )
        await self.db.commit()
        return cursor.rowcount

    async def count_by_scope(
        self, scope: str, workspace_root: str | None = None
    ) -> int:
        if workspace_root is not None:
            row = await self.db.fetchone(_SQL_COUNT, (scope, workspace_root))
        else:
            row = await self.db.fetchone(_SQL_COUNT_GLOBAL, (scope,))
        return row["cnt"] if row else 0


__all__ = ["MemoryRepository"]
