from __future__ import annotations

from pathlib import Path

import pytest

from codepilot.db import DatabaseManager
from codepilot.db.repositories.audit_repo import AuditRepository


@pytest.fixture
async def repo(tmp_path: Path) -> AuditRepository:
    db = DatabaseManager(tmp_path / "test.db")
    await db.connect()
    yield AuditRepository(db)
    await db.close()


class TestAuditRepository:
    async def test_log_and_list_recent(self, repo: AuditRepository) -> None:
        await repo.log("2026-01-01T00:00:00", "TEST", "{}")
        await repo.log("2026-01-02T00:00:00", "TEST2", '{"key":"val"}')
        entries = await repo.list_recent(10)
        assert len(entries) == 2
        assert entries[0]["event_type"] == "TEST2"
        assert entries[1]["event_type"] == "TEST"

    async def test_count_by_event_type(self, repo: AuditRepository) -> None:
        await repo.log("2026-01-01T00:00:00", "CMD_BLOCKED", "{}")
        await repo.log("2026-01-02T00:00:00", "CMD_BLOCKED", "{}")
        await repo.log("2026-01-03T00:00:00", "YOLO", "{}")
        assert await repo.count_by_event_type("CMD_BLOCKED") == 2
        assert await repo.count_by_event_type("YOLO") == 1
        assert await repo.count_by_event_type("UNKNOWN") == 0

    async def test_log_with_all_fields(self, repo: AuditRepository) -> None:
        await repo.log(
            "2026-01-01T00:00:00", "TEST", '{"cmd":"ls"}',
            user="alice", result="ok", error=None,
            request_id="req-1", session_id="sess-1", trace_id="trace-1",
        )
        rows = await repo.list_recent(1)
        assert rows[0]["user"] == "alice"
        assert rows[0]["request_id"] == "req-1"
