from __future__ import annotations

from pathlib import Path

import pytest

from codepilot.db import DatabaseManager


@pytest.fixture
async def db(tmp_path: Path) -> DatabaseManager:
    db_path = tmp_path / "test.db"
    manager = DatabaseManager(db_path)
    await manager.connect()
    yield manager
    await manager.close()


class TestDatabaseManager:
    async def test_connect_creates_db_file(self, tmp_path: Path) -> None:
        db_path = tmp_path / "test.db"
        async with DatabaseManager(db_path) as mgr:
            row = await mgr.fetchone(
                "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
            )
            assert row is not None

    async def test_schema_tables_exist(self, db: DatabaseManager) -> None:
        tables = await db.fetchall(
            "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
        )
        table_names = [row["name"] for row in tables]
        assert "schema_migrations" in table_names
        assert "sessions" in table_names
        assert "memories" in table_names
        assert "audit_logs" in table_names

    async def test_execute_insert_and_fetch(self, db: DatabaseManager) -> None:
        await db.execute(
            "INSERT INTO audit_logs (timestamp, event_type, details) VALUES (?, ?, ?)",
            ("2026-01-01T00:00:00", "TEST", "{}"),
        )
        await db.commit()
        row = await db.fetchone(
            "SELECT event_type FROM audit_logs WHERE event_type = ?", ("TEST",)
        )
        assert row is not None
        assert row["event_type"] == "TEST"

    async def test_close_twice(self, db: DatabaseManager) -> None:
        await db.close()
        await db.close()

    async def test_conn_access_before_connect_raises(self) -> None:
        db = DatabaseManager(Path("/tmp/no_exist/test.db"))
        with pytest.raises(RuntimeError, match="未连接"):
            _ = db.conn
