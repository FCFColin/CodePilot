from __future__ import annotations

import json
import time
from typing import Any

import structlog

from codepilot.db.manager import DatabaseManager
from codepilot.session._record import SessionRecord

logger = structlog.get_logger(__name__)


def _parse_time(iso_time_str: str) -> float:
    from datetime import datetime

    dt = datetime.fromisoformat(iso_time_str)
    if dt.tzinfo is None:
        return dt.timestamp()
    return dt.timestamp()


class SessionRepository:
    def __init__(self, db: DatabaseManager) -> None:
        self.db = db

    async def save(self, record: SessionRecord) -> None:
        await self.db.execute(
            """INSERT OR REPLACE INTO sessions
               (session_id, start_time, end_time, workspace_root,
                messages, tool_calls, token_usage, provider, model)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                record["session_id"],
                record["start_time"],
                record.get("end_time"),
                record.get("workspace_root", ""),
                json.dumps(record.get("messages", []), ensure_ascii=False),
                json.dumps(record.get("tool_calls", []), ensure_ascii=False),
                json.dumps(record.get("token_usage", {}), ensure_ascii=False),
                record.get("provider", ""),
                record.get("model", ""),
            ),
        )
        await self.db.commit()

    async def load(self, session_id: str) -> SessionRecord | None:
        row = await self.db.fetchone(
            "SELECT * FROM sessions WHERE session_id = ?",
            (session_id,),
        )
        if row is None:
            return None
        return self._row_to_record(row)

    async def list_sessions(self, limit: int = 20) -> list[SessionRecord]:
        rows = await self.db.fetchall(
            "SELECT * FROM sessions ORDER BY start_time DESC LIMIT ?",
            (limit,),
        )
        return [self._row_to_record(row) for row in rows]

    async def get_latest(self) -> SessionRecord | None:
        rows = await self.db.fetchall(
            "SELECT * FROM sessions ORDER BY start_time DESC LIMIT 1"
        )
        return self._row_to_record(rows[0]) if rows else None

    async def cleanup_old_sessions(
        self, max_age_days: int = 30, max_count: int = 100
    ) -> int:
        now = time.time()
        max_age_seconds = max_age_days * 86400
        cutoff = now - max_age_seconds

        all_rows = await self.db.fetchall(
            "SELECT session_id, start_time FROM sessions ORDER BY start_time DESC"
        )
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
                await self.db.execute(
                    "DELETE FROM sessions WHERE session_id = ?",
                    (row["session_id"],),
                )
                deleted += 1
        if deleted:
            await self.db.commit()
        return deleted

    def _row_to_record(self, row: Any) -> SessionRecord:
        return SessionRecord(
            session_id=row["session_id"],
            start_time=row["start_time"],
            end_time=row["end_time"],
            workspace_root=row["workspace_root"],
            messages=json.loads(row["messages"]),
            tool_calls=json.loads(row["tool_calls"]),
            token_usage=json.loads(row["token_usage"]),
            provider=row["provider"],
            model=row["model"],
            schema_version=1,
        )


__all__ = ["SessionRepository"]
