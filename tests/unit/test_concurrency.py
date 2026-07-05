"""并发竞态测试。

覆盖 SessionStorage、MemoryManager、AsyncLimiter 的并发读写场景，
验证多线程/多协程同时操作共享可变状态时不崩溃且数据合理。
"""

from __future__ import annotations

import asyncio
import threading
from pathlib import Path
from typing import Any

import pytest
from aiolimiter import AsyncLimiter

from codepilot.memory.manager import MemoryManager
from codepilot.session._record import SessionRecord
from codepilot.session.storage import SessionStorage


def _make_record(
    session_id: str, messages: list[dict[str, Any]] | None = None
) -> SessionRecord:
    """构造测试用 SessionRecord。"""
    return SessionRecord(
        session_id=session_id,
        start_time="2026-01-01T00:00:00",
        end_time=None,
        workspace_root="/tmp/test",
        messages=messages if messages is not None else [],
        tool_calls=[],
        token_usage={"input_tokens": 0, "output_tokens": 0, "total": 0},
        provider="deepseek",
        model="test-model",
    )


class TestSessionStorageConcurrency:
    """SessionStorage 并发读写测试。"""

    def test_concurrent_saves(self, tmp_path: Path) -> None:
        """多个线程同时保存不同会话不应丢失数据。"""
        storage = SessionStorage(sessions_dir=tmp_path / "sessions")
        errors: list[Exception] = []

        def save_session(i: int) -> None:
            try:
                record = _make_record(
                    session_id=f"session-{i}",
                    messages=[{"role": "user", "content": f"msg-{i}"}],
                )
                asyncio.run(storage.save(record))
            except Exception as e:
                errors.append(e)

        threads = [threading.Thread(target=save_session, args=(i,)) for i in range(10)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        assert len(errors) == 0
        # 所有 10 个会话文件应存在
        saved_files = list((tmp_path / "sessions").glob("*.json"))
        assert len(saved_files) == 10

    def test_concurrent_read_write(self, tmp_path: Path) -> None:
        """同时读写同一会话不应崩溃。"""
        storage = SessionStorage(sessions_dir=tmp_path / "sessions")
        record = _make_record(session_id="concurrent-session")
        asyncio.run(storage.save(record))
        errors: list[Exception] = []

        def writer() -> None:
            for i in range(5):
                try:
                    record["messages"] = [{"role": "user", "content": f"msg-{i}"}]
                    asyncio.run(storage.save(record))
                except Exception as e:
                    errors.append(e)

        def reader() -> None:
            for _ in range(5):
                try:
                    asyncio.run(storage.load("concurrent-session"))
                except Exception as e:
                    errors.append(e)

        t1 = threading.Thread(target=writer)
        t2 = threading.Thread(target=reader)
        t1.start()
        t2.start()
        t1.join()
        t2.join()

        # 不应有 TypeError/AttributeError 等严重错误
        serious_errors = [
            e for e in errors if isinstance(e, TypeError | AttributeError)
        ]
        assert len(serious_errors) == 0


class TestMemoryManagerConcurrency:
    """MemoryManager 并发操作测试。"""

    def test_concurrent_save_and_load(self, tmp_path: Path) -> None:
        """同时保存和加载记忆不应崩溃。"""
        # 将全局记忆路径重定向到临时目录，避免写入真实 home
        global_dir = tmp_path / "home" / ".codepilot"
        global_dir.mkdir(parents=True, exist_ok=True)
        global_file = global_dir / "memories.json"

        manager = MemoryManager(str(tmp_path))
        manager._global_memories_path = global_file

        errors: list[Exception] = []

        def saver() -> None:
            for i in range(5):
                try:
                    manager.save_global_memory(f"key-{i}", f"value-{i}")
                except Exception as e:
                    errors.append(e)

        def loader() -> None:
            for _ in range(5):
                try:
                    manager.list_memories()
                except Exception as e:
                    errors.append(e)

        t1 = threading.Thread(target=saver)
        t2 = threading.Thread(target=loader)
        t1.start()
        t2.start()
        t1.join()
        t2.join()

        # 不应有严重错误
        serious_errors = [
            e for e in errors if isinstance(e, TypeError | AttributeError)
        ]
        assert len(serious_errors) == 0


class TestRateLimiterConcurrency:
    """AsyncLimiter 并发节流测试。"""

    @pytest.mark.asyncio
    async def test_concurrent_acquire_throttles(self) -> None:
        """并发获取配额时，超额请求被节流而非崩溃。"""
        # 容量 5/分钟：前 5 个立即通过，更多请求需等待，故用 has_capacity 验证
        limiter = AsyncLimiter(5, 60)

        async def acquire() -> None:
            async with limiter:
                pass

        # 一次性获取 5 个配额（容量上限），不应阻塞
        await asyncio.gather(*[acquire() for _ in range(5)])
        # 配额耗尽后无剩余容量
        assert limiter.has_capacity() is False
