from __future__ import annotations

from typing import Any

import structlog

from codepilot.db.manager import DatabaseManager

logger = structlog.get_logger(__name__)


class AuditRepository:
    def __init__(self, db: DatabaseManager) -> None:
        self.db = db

    async def log(
        self,
        timestamp: str,
        event_type: str,
        details: str = "{}",
        user: str | None = None,
        result: str | None = None,
        error: str | None = None,
        request_id: str | None = None,
        session_id: str | None = None,
        trace_id: str | None = None,
    ) -> None:
        await self.db.execute(
            """INSERT INTO audit_logs
               (timestamp, event_type, details, user, result, error,
                request_id, session_id, trace_id)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (timestamp, event_type, details, user, result, error,
             request_id, session_id, trace_id),
        )
        await self.db.commit()

    async def list_recent(self, limit: int = 50) -> list[dict[str, Any]]:
        rows = await self.db.fetchall(
            "SELECT * FROM audit_logs ORDER BY timestamp DESC LIMIT ?",
            (limit,),
        )
        return [dict(row) for row in rows]

    async def count_by_event_type(self, event_type: str) -> int:
        row = await self.db.fetchone(
            "SELECT COUNT(*) AS cnt FROM audit_logs WHERE event_type = ?",
            (event_type,),
        )
        return row["cnt"] if row else 0


__all__ = ["AuditRepository"]
