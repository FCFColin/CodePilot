import pytest

from codepilot.memory.store import MemoryEntry, NoopMemoryStore
from codepilot.memory.store import MemoryStore as MemoryStoreProtocol


@pytest.mark.asyncio
async def test_noop_store():
    store = NoopMemoryStore()
    await store.save(MemoryEntry(text="hello", scope="project"))
    items = await store.list()
    assert items == []
    assert await store.delete(0) is True
    await store.clear()


def test_memory_entry_defaults():
    entry = MemoryEntry(text="test")
    assert entry.text == "test"
    assert entry.scope == "project"
    assert entry.created_at == ""
    assert entry.tags is None


def test_memory_entry_with_tags():
    entry = MemoryEntry(text="test", tags=["foo", "bar"])
    assert entry.tags == ["foo", "bar"]


def test_is_protocol():
    # NoopMemoryStore should satisfy MemoryStore protocol
    assert isinstance(NoopMemoryStore(), MemoryStoreProtocol)
