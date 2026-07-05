from __future__ import annotations

from pathlib import Path

import pytest

from codepilot.db import DatabaseManager
from codepilot.db.repositories.memory_repo import MemoryRepository


@pytest.fixture
async def repo(tmp_path: Path) -> MemoryRepository:
    db = DatabaseManager(tmp_path / "test.db")
    await db.connect()
    yield MemoryRepository(db)
    await db.close()


class TestMemoryRepository:
    async def test_add_and_list_by_scope(self, repo: MemoryRepository) -> None:
        id1 = await repo.add("memory1", "project", "/tmp/ws")
        id2 = await repo.add("memory2", "project", "/tmp/ws")
        items = await repo.list_by_scope("project", "/tmp/ws")
        assert len(items) == 2
        assert items[0]["text"] == "memory1"
        assert items[1]["text"] == "memory2"

    async def test_scope_separation(self, repo: MemoryRepository) -> None:
        await repo.add("proj", "project", "/tmp/ws")
        await repo.add("gen", "general", None)
        proj = await repo.list_by_scope("project", "/tmp/ws")
        gen = await repo.list_by_scope("general", None)
        assert len(proj) == 1
        assert len(gen) == 1
        assert proj[0]["text"] == "proj"
        assert gen[0]["text"] == "gen"

    async def test_delete(self, repo: MemoryRepository) -> None:
        id1 = await repo.add("m1", "project", "/tmp/ws")
        id2 = await repo.add("m2", "project", "/tmp/ws")
        assert await repo.delete(id1) is True
        items = await repo.list_by_scope("project", "/tmp/ws")
        assert len(items) == 1
        assert items[0]["text"] == "m2"

    async def test_delete_nonexistent(self, repo: MemoryRepository) -> None:
        assert await repo.delete(999) is False

    async def test_delete_all_by_scope(self, repo: MemoryRepository) -> None:
        await repo.add("a", "project", "/tmp/ws")
        await repo.add("b", "project", "/tmp/ws")
        await repo.add("c", "general", None)
        deleted = await repo.delete_all_by_scope("project", "/tmp/ws")
        assert deleted == 2
        remaining = await repo.list_by_scope("general", None)
        assert len(remaining) == 1

    async def test_count_by_scope(self, repo: MemoryRepository) -> None:
        await repo.add("a", "project", "/tmp/ws")
        await repo.add("b", "project", "/tmp/ws")
        await repo.add("c", "general", None)
        assert await repo.count_by_scope("project", "/tmp/ws") == 2
        assert await repo.count_by_scope("general", None) == 1
