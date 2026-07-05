from __future__ import annotations

from pathlib import Path

import pytest

from codepilot.db import DatabaseManager
from codepilot.db.repositories.session_repo import SessionRepository
from codepilot.session._record import SessionRecord


@pytest.fixture
async def repo(tmp_path: Path) -> SessionRepository:
    db = DatabaseManager(tmp_path / "test.db")
    await db.connect()
    yield SessionRepository(db)
    await db.close()


SAMPLE_RECORD = SessionRecord(
    session_id="abc123-1700000000",
    start_time="2026-01-01T00:00:00",
    end_time=None,
    workspace_root="/tmp/ws",
    messages=[{"role": "user", "content": "hello"}],
    tool_calls=[{"tool_name": "bash", "arguments": {"cmd": "ls"}, "result": "ok", "duration_ms": 100, "timestamp": "2026-01-01T00:00:01"}],
    token_usage={"input_tokens": 10, "output_tokens": 20, "total": 30},
    provider="openai",
    model="gpt-4",
    schema_version=1,
)


class TestSessionRepository:
    async def test_save_and_load(self, repo: SessionRepository) -> None:
        await repo.save(SAMPLE_RECORD)
        loaded = await repo.load("abc123-1700000000")
        assert loaded is not None
        assert loaded["session_id"] == "abc123-1700000000"
        assert loaded["messages"] == [{"role": "user", "content": "hello"}]

    async def test_load_nonexistent(self, repo: SessionRepository) -> None:
        loaded = await repo.load("nonexistent")
        assert loaded is None

    async def test_list_sessions(self, repo: SessionRepository) -> None:
        r1 = SessionRecord(**{**SAMPLE_RECORD, "session_id": "sess-1", "start_time": "2026-01-02T00:00:00"})
        r2 = SessionRecord(**{**SAMPLE_RECORD, "session_id": "sess-2", "start_time": "2026-01-01T00:00:00"})
        await repo.save(r1)
        await repo.save(r2)
        sessions = await repo.list_sessions(limit=10)
        assert len(sessions) == 2
        assert sessions[0]["session_id"] == "sess-1"

    async def test_get_latest(self, repo: SessionRepository) -> None:
        assert await repo.get_latest() is None
        await repo.save(SAMPLE_RECORD)
        latest = await repo.get_latest()
        assert latest is not None
        assert latest["session_id"] == "abc123-1700000000"

    async def test_cleanup_old_sessions(self, repo: SessionRepository) -> None:
        from datetime import UTC, datetime
        now = datetime.now(UTC).isoformat()
        old_record = SessionRecord(**{**SAMPLE_RECORD, "session_id": "old-sess", "start_time": "2020-01-01T00:00:00"})
        new_record = SessionRecord(**{**SAMPLE_RECORD, "session_id": "new-sess", "start_time": now})
        await repo.save(old_record)
        await repo.save(new_record)
        deleted = await repo.cleanup_old_sessions(max_age_days=30, max_count=100)
        assert deleted == 1
        assert await repo.load("new-sess") is not None
        assert await repo.load("old-sess") is None
