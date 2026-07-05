"""会话持久化集成测试。

验证 SessionManager 和 SessionStorage 的保存、加载、崩溃恢复行为。
使用 tmp_path 隔离文件系统副作用，mock _auto_export_log 避免写入全局目录。
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from codepilot.session.manager import SessionManager
from codepilot.session._record import SessionError, SessionRecord
from codepilot.session.storage import SessionStorage

# ============================================================================
# 辅助函数
# ============================================================================


def _make_manager(
    tmp_path: Path,
    provider: str = "test_provider",
    model: str = "test_model",
) -> SessionManager:
    """创建使用 tmp_path 的 SessionManager。"""
    storage = SessionStorage(sessions_dir=tmp_path / "sessions")
    return SessionManager(
        storage=storage,
        provider=provider,
        model=model,
        workspace_root=tmp_path,
    )


def _suppress_auto_export(
    manager: SessionManager, monkeypatch: pytest.MonkeyPatch
) -> None:
    """抑制 _auto_export_log 的全局目录写入副作用。"""
    monkeypatch.setattr(manager, "_auto_export_log", lambda: None)


# ============================================================================
# 会话保存测试
# ============================================================================


@pytest.mark.integration
class TestSessionSave:
    """会话保存到文件测试。"""

    async def test_save_creates_json_file(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """保存后文件存在且包含正确的会话数据。"""
        manager = _make_manager(tmp_path)
        _suppress_auto_export(manager, monkeypatch)

        session_id = manager.start_session()
        manager.add_message("user", "Hello")
        manager.add_message("assistant", "Hi there")
        manager.record_tool_call("read_file", {"path": "test.txt"}, "content", 100)
        await manager.save()

        # 验证文件存在
        file_path = tmp_path / "sessions" / f"{session_id}.json"
        assert file_path.exists()

        # 验证文件内容
        data: dict[str, Any] = json.loads(file_path.read_text(encoding="utf-8"))
        assert data["session_id"] == session_id
        assert data["provider"] == "test_provider"
        assert data["model"] == "test_model"
        assert data["workspace_root"] == str(tmp_path)
        assert len(data["messages"]) == 2
        assert data["messages"][0] == {"role": "user", "content": "Hello"}
        assert data["messages"][1] == {"role": "assistant", "content": "Hi there"}
        assert len(data["tool_calls"]) == 1
        assert data["tool_calls"][0]["tool_name"] == "read_file"
        assert data["tool_calls"][0]["duration_ms"] == 100

    async def test_save_includes_token_usage(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """保存的记录包含 token 用量统计。"""
        manager = _make_manager(tmp_path)
        _suppress_auto_export(manager, monkeypatch)

        manager.start_session()
        manager.add_message("user", "A" * 40)  # ~10 tokens
        manager.add_message("assistant", "B" * 80)  # ~20 tokens
        await manager.save()

        record = manager.get_record()
        assert record["token_usage"]["input_tokens"] > 0
        assert record["token_usage"]["output_tokens"] > 0
        assert record["token_usage"]["total"] == (
            record["token_usage"]["input_tokens"]
            + record["token_usage"]["output_tokens"]
        )

    async def test_save_redacts_sensitive_arguments(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """工具参数中的敏感字段（api_key/password/token）被脱敏。"""
        manager = _make_manager(tmp_path)
        _suppress_auto_export(manager, monkeypatch)

        manager.start_session()
        manager.record_tool_call(
            "shell_exec",
            {
                "command": "echo",
                "api_key": "secret123",
                "password": "pass456",
                "token": "tok789",
            },
            "output",
            50,
        )
        await manager.save()

        record = manager.get_record()
        tool_call = record["tool_calls"][0]
        assert tool_call["arguments"]["api_key"] == "[REDACTED]"
        assert tool_call["arguments"]["password"] == "[REDACTED]"
        assert tool_call["arguments"]["token"] == "[REDACTED]"
        # 非敏感字段保留
        assert tool_call["arguments"]["command"] == "echo"


# ============================================================================
# 会话加载测试
# ============================================================================


@pytest.mark.integration
class TestSessionLoad:
    """会话从文件加载测试。"""

    async def test_load_history_returns_messages(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """load_history 返回保存的消息列表。"""
        manager = _make_manager(tmp_path)
        _suppress_auto_export(manager, monkeypatch)

        session_id = manager.start_session()
        manager.add_message("user", "Question")
        manager.add_message("assistant", "Answer")
        await manager.save()

        messages = await manager.load_history(session_id)
        assert len(messages) == 2
        assert messages[0] == {"role": "user", "content": "Question"}
        assert messages[1] == {"role": "assistant", "content": "Answer"}

    async def test_load_nonexistent_raises_error(self, tmp_path: Path) -> None:
        """加载不存在的会话抛出 SessionError。"""
        storage = SessionStorage(sessions_dir=tmp_path / "sessions")
        with pytest.raises(SessionError, match="会话不存在"):
            await storage.load("nonexistent_id")

    async def test_storage_load_returns_full_record(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """SessionStorage.load 返回完整的 SessionRecord。"""
        manager = _make_manager(tmp_path)
        _suppress_auto_export(manager, monkeypatch)

        session_id = manager.start_session()
        manager.add_message("user", "Hello")
        await manager.save()

        record: SessionRecord = await manager.storage.load(session_id)
        assert record["session_id"] == session_id
        assert record["provider"] == "test_provider"
        assert len(record["messages"]) == 1
        assert record["token_usage"]["total"] > 0


# ============================================================================
# 崩溃恢复测试
# ============================================================================


@pytest.mark.integration
class TestSessionRecovery:
    """模拟崩溃后用新 SessionManager 恢复会话历史。"""

    async def test_recovery_with_new_manager(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """崩溃恢复：新 manager 从磁盘加载旧会话历史。"""
        # 第一个 manager 写入会话
        manager1 = _make_manager(tmp_path, provider="prov1", model="model1")
        _suppress_auto_export(manager1, monkeypatch)

        session_id = manager1.start_session()
        for i in range(4):
            manager1.add_message("user", f"User message {i}")
            manager1.add_message("assistant", f"Assistant response {i}")
        await manager1.save()

        # 模拟崩溃：创建全新的 manager（不共享内存状态）
        manager2 = _make_manager(tmp_path, provider="prov1", model="model1")
        _suppress_auto_export(manager2, monkeypatch)

        # 新 manager 加载旧会话历史
        messages = await manager2.load_history(session_id)
        assert len(messages) == 8
        assert messages[0] == {"role": "user", "content": "User message 0"}
        assert messages[7] == {"role": "assistant", "content": "Assistant response 3"}

    async def test_recovery_preserves_tool_calls(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """崩溃恢复后工具调用记录完整保留。"""
        manager1 = _make_manager(tmp_path)
        _suppress_auto_export(manager1, monkeypatch)

        session_id = manager1.start_session()
        manager1.add_message("user", "Read file")
        manager1.record_tool_call("read_file", {"path": "a.py"}, "content of a.py", 50)
        manager1.record_tool_call(
            "write_file",
            {"path": "b.py", "content": "x"},
            "File written",
            80,
        )
        await manager1.save()

        # 新 manager 加载
        storage2 = SessionStorage(sessions_dir=tmp_path / "sessions")
        record = await storage2.load(session_id)
        assert len(record["tool_calls"]) == 2
        assert record["tool_calls"][0]["tool_name"] == "read_file"
        assert record["tool_calls"][1]["tool_name"] == "write_file"
        assert record["tool_calls"][0]["result"] == "content of a.py"

    async def test_list_sessions_after_recovery(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """崩溃恢复后能列出所有历史会话。"""
        # 保存 3 个会话
        for i in range(3):
            manager = _make_manager(tmp_path)
            _suppress_auto_export(manager, monkeypatch)
            manager.start_session()
            manager.add_message("user", f"message_{i}")
            await manager.save()

        # 新 storage 列出会话
        storage = SessionStorage(sessions_dir=tmp_path / "sessions")
        sessions = await storage.list_sessions()
        assert len(sessions) == 3

        latest = await storage.get_latest()
        assert latest is not None
        assert latest["messages"][0]["content"] == "message_2"
