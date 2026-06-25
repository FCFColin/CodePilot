"""跨会话持久记忆系统单元测试。

覆盖：保存/加载项目记忆、保存/加载全局记忆、删除记忆、
格式化输出、空记忆。
"""

from __future__ import annotations

import json
import threading
from pathlib import Path
from typing import Any

import pytest
import structlog

from codepilot.memory.manager import MemoryManager


class TestSaveAndLoadProjectMemory:
    """项目级记忆保存与加载测试。"""

    def test_save_project_memory(self, tmp_path: Any) -> None:
        """保存项目级记忆到文件。"""
        manager = MemoryManager(str(tmp_path))
        manager.save_project_memory("使用 pytest 进行测试")
        # 验证文件已创建
        mem_file = tmp_path / ".codepilot" / "memories.md"
        assert mem_file.is_file()
        content = mem_file.read_text(encoding="utf-8")
        assert "使用 pytest 进行测试" in content

    def test_load_project_memory_on_init(self, tmp_path: Any) -> None:
        """初始化时加载已有项目记忆。"""
        # 先创建记忆文件
        mem_file = tmp_path / ".codepilot" / "memories.md"
        mem_file.parent.mkdir(parents=True, exist_ok=True)
        mem_file.write_text(
            "# Project Memories\n\n- 记忆1\n- 记忆2",
            encoding="utf-8",
        )
        # 重新创建 manager
        manager = MemoryManager(str(tmp_path))
        assert "记忆1" in manager._project_memories
        assert "记忆2" in manager._project_memories

    def test_save_multiple_project_memories(self, tmp_path: Any) -> None:
        """保存多条项目记忆。"""
        manager = MemoryManager(str(tmp_path))
        manager.save_project_memory("第一条")
        manager.save_project_memory("第二条")
        assert len(manager._project_memories) == 2
        # 验证持久化
        mem_file = tmp_path / ".codepilot" / "memories.md"
        content = mem_file.read_text(encoding="utf-8")
        assert "第一条" in content
        assert "第二条" in content


class TestSaveAndLoadGlobalMemory:
    """用户级记忆保存与加载测试。"""

    def test_save_global_memory(
        self, tmp_path: Any, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """保存用户级记忆到文件。"""
        # 将全局记忆路径重定向到临时目录
        global_dir = tmp_path / "home" / ".codepilot"
        global_dir.mkdir(parents=True, exist_ok=True)
        global_file = global_dir / "memories.json"

        manager = MemoryManager(str(tmp_path))
        manager._global_memories_path = global_file

        manager.save_global_memory("偏好设置1", scope="preferences")
        assert global_file.is_file()
        data = json.loads(global_file.read_text(encoding="utf-8"))
        assert len(data) == 1
        assert data[0]["text"] == "偏好设置1"
        assert data[0]["scope"] == "preferences"
        assert "created_at" in data[0]

    def test_load_global_memory_on_init(self, tmp_path: Any) -> None:
        """初始化时加载已有全局记忆。"""
        global_dir = tmp_path / "home" / ".codepilot"
        global_dir.mkdir(parents=True, exist_ok=True)
        global_file = global_dir / "memories.json"
        global_file.write_text(
            json.dumps(
                [
                    {
                        "text": "全局记忆1",
                        "scope": "general",
                        "created_at": "2024-01-01",
                    },
                ]
            ),
            encoding="utf-8",
        )

        manager = MemoryManager(str(tmp_path))
        manager._global_memories_path = global_file
        manager._global_memories = []
        manager._load_memories()
        assert len(manager._global_memories) == 1
        assert manager._global_memories[0]["text"] == "全局记忆1"


class TestDeleteMemory:
    """记忆删除测试。"""

    @pytest.mark.parametrize(
        "initial_count,index,expected_result,expected_remaining",
        [
            (2, 1, True, 1),
            (1, 5, False, 1),
            (1, -1, False, 1),
        ],
        ids=["project_valid", "project_invalid", "project_negative"],
    )
    def test_delete_project_memory_by_index(
        self,
        tmp_path: Any,
        initial_count: int,
        index: int,
        expected_result: bool,
        expected_remaining: int,
    ) -> None:
        """按索引删除项目记忆。"""
        manager = MemoryManager(str(tmp_path))
        for i in range(initial_count):
            manager.save_project_memory(f"记忆{i}")
        result = manager.delete_project_memory(index)
        assert result is expected_result
        assert len(manager._project_memories) == expected_remaining

    def test_delete_global_memory_valid_index(self, tmp_path: Any) -> None:
        """删除有效的全局记忆索引。"""
        global_dir = tmp_path / "home" / ".codepilot"
        global_dir.mkdir(parents=True, exist_ok=True)
        global_file = global_dir / "memories.json"

        manager = MemoryManager(str(tmp_path))
        manager._global_memories_path = global_file
        manager.save_global_memory("保留")
        manager.save_global_memory("删除")
        result = manager.delete_global_memory(1)
        assert result is True
        assert len(manager._global_memories) == 1

    def test_delete_global_memory_invalid_index(self, tmp_path: Any) -> None:
        """删除无效的全局记忆索引返回 False。"""
        global_dir = tmp_path / "home" / ".codepilot"
        global_dir.mkdir(parents=True, exist_ok=True)
        global_file = global_dir / "memories.json"

        manager = MemoryManager(str(tmp_path))
        manager._global_memories_path = global_file
        manager.save_global_memory("唯一")
        result = manager.delete_global_memory(-1)
        assert result is False


class TestGetAllMemoriesText:
    """格式化记忆文本测试。"""

    def test_with_project_memories(self, tmp_path: Any) -> None:
        """包含项目记忆的格式化输出。"""
        manager = MemoryManager(str(tmp_path))
        manager.save_project_memory("项目记忆1")
        text = manager.get_all_memories_text()
        assert "[Project Memory]" in text
        assert "项目记忆1" in text

    def test_with_global_memories(self, tmp_path: Any) -> None:
        """包含全局记忆的格式化输出。"""
        global_dir = tmp_path / "home" / ".codepilot"
        global_dir.mkdir(parents=True, exist_ok=True)
        global_file = global_dir / "memories.json"

        manager = MemoryManager(str(tmp_path))
        manager._global_memories_path = global_file
        manager.save_global_memory("全局记忆1")
        text = manager.get_all_memories_text()
        assert "[Global Memory]" in text
        assert "全局记忆1" in text

    def test_with_both_memories(self, tmp_path: Any) -> None:
        """同时包含项目和全局记忆。"""
        global_dir = tmp_path / "home" / ".codepilot"
        global_dir.mkdir(parents=True, exist_ok=True)
        global_file = global_dir / "memories.json"

        manager = MemoryManager(str(tmp_path))
        manager._global_memories_path = global_file
        manager.save_project_memory("项目记忆")
        manager.save_global_memory("全局记忆")
        text = manager.get_all_memories_text()
        assert "[Project Memory]" in text
        assert "[Global Memory]" in text


class TestEmptyMemories:
    """空记忆测试。"""

    def test_empty_memories_text(self, tmp_path: Any) -> None:
        """无记忆时格式化输出为空字符串。"""
        manager = MemoryManager(str(tmp_path))
        text = manager.get_all_memories_text()
        assert text == ""

    def test_empty_list_memories(self, tmp_path: Any) -> None:
        """无记忆时 list_memories 返回空列表。"""
        manager = MemoryManager(str(tmp_path))
        result = manager.list_memories()
        assert result["project"] == []
        assert result["global"] == []

    def test_load_nonexistent_files(self, tmp_path: Any) -> None:
        """记忆文件不存在时不报错。"""
        manager = MemoryManager(str(tmp_path))
        assert manager._project_memories == []
        assert manager._global_memories == []


# ============================================================================
# 扩展测试：schema 迁移、并发写入、损坏恢复、空文件、保存失败
# ============================================================================


class TestMemoryExtended:
    """记忆系统扩展测试：schema 迁移、并发、损坏恢复、边界路径。"""

    def test_schema_migration_v0_to_v1(self, tmp_path: Any) -> None:
        """v0 全局记忆（无 schema_version）加载时迁移到 v1。"""
        global_dir = tmp_path / "home" / ".codepilot"
        global_dir.mkdir(parents=True, exist_ok=True)
        global_file = global_dir / "memories.json"
        # v0 格式：无 schema_version 字段
        global_file.write_text(
            json.dumps(
                [
                    {
                        "text": "旧记忆",
                        "scope": "general",
                        "created_at": "2024-01-01",
                    }
                ]
            ),
            encoding="utf-8",
        )

        manager = MemoryManager(str(tmp_path))
        manager._global_memories_path = global_file
        manager._global_memories = []
        manager._load_memories()

        assert len(manager._global_memories) == 1
        # 迁移后应有 schema_version=1
        assert manager._global_memories[0]["schema_version"] == 1
        assert manager._global_memories[0]["text"] == "旧记忆"

    def test_corrupted_json_recovery(self, tmp_path: Any) -> None:
        """全局记忆 JSON 损坏时优雅降级（空列表，不抛异常）。"""
        global_dir = tmp_path / "home" / ".codepilot"
        global_dir.mkdir(parents=True, exist_ok=True)
        global_file = global_dir / "memories.json"
        global_file.write_text("{invalid json content!!!", encoding="utf-8")

        manager = MemoryManager(str(tmp_path))
        manager._global_memories_path = global_file
        manager._global_memories = []
        # 不应抛异常
        with structlog.testing.capture_logs() as cap_logs:
            manager._load_memories()
        # 损坏时降级为空列表
        assert manager._global_memories == []
        # 应记录警告
        warnings = [e for e in cap_logs if e["log_level"] == "warning"]
        assert any("加载全局记忆失败" in str(e.get("event", "")) for e in warnings)

    def test_concurrent_writes_extended(self, tmp_path: Any) -> None:
        """多线程并发写入项目记忆不丢失数据。"""
        manager = MemoryManager(str(tmp_path))
        errors: list[Exception] = []

        def writer(start: int) -> None:
            for i in range(start, start + 10):
                try:
                    manager.save_project_memory(f"thread-{i}")
                except Exception as e:  # noqa: BLE001
                    errors.append(e)

        threads = [threading.Thread(target=writer, args=(i * 10,)) for i in range(4)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        assert errors == []
        # 4 线程 × 10 条 = 40 条
        assert len(manager._project_memories) == 40

    def test_empty_memory_file_extended(self, tmp_path: Any) -> None:
        """空记忆文件加载不报错，返回空列表。"""
        # 空的项目记忆文件
        mem_file = tmp_path / ".codepilot" / "memories.md"
        mem_file.parent.mkdir(parents=True, exist_ok=True)
        mem_file.write_text("", encoding="utf-8")
        # 空的全局记忆文件
        global_dir = tmp_path / "home" / ".codepilot"
        global_dir.mkdir(parents=True, exist_ok=True)
        global_file = global_dir / "memories.json"
        global_file.write_text("[]", encoding="utf-8")

        manager = MemoryManager(str(tmp_path))
        manager._global_memories_path = global_file
        manager._global_memories = []
        manager._load_memories()
        assert manager._project_memories == []
        assert manager._global_memories == []

    def test_clear_all_memories_extended(self, tmp_path: Any) -> None:
        """clear_all_memories 清空内存并持久化空文件。"""
        global_dir = tmp_path / "home" / ".codepilot"
        global_dir.mkdir(parents=True, exist_ok=True)
        global_file = global_dir / "memories.json"

        manager = MemoryManager(str(tmp_path))
        manager._global_memories_path = global_file
        manager.save_project_memory("项目记忆")
        manager.save_global_memory("全局记忆")
        assert len(manager._project_memories) == 1
        assert len(manager._global_memories) == 1

        manager.clear_all_memories()
        assert manager._project_memories == []
        assert manager._global_memories == []
        # 验证文件已持久化为空
        project_content = manager._project_memories_path.read_text(encoding="utf-8")
        assert "项目记忆" not in project_content
        global_content = json.loads(global_file.read_text(encoding="utf-8"))
        assert global_content == []

    def test_save_project_memory_oserror(
        self, tmp_path: Any, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """项目记忆保存 OSError 时记录异常但不抛出。"""
        manager = MemoryManager(str(tmp_path))

        def raise_oserror(*args: Any, **kwargs: Any) -> None:
            raise OSError("disk full")

        monkeypatch.setattr("codepilot.memory.manager.atomic_write", raise_oserror)
        with structlog.testing.capture_logs() as cap_logs:
            manager.save_project_memory("测试")
        # 不应抛异常，但记录 exception 日志（structlog exception 级别为 error）
        errors = [e for e in cap_logs if e["log_level"] == "error"]
        assert len(errors) >= 1
        assert any("保存项目记忆失败" in str(e.get("event", "")) for e in errors)

    def test_save_global_memory_oserror(
        self, tmp_path: Any, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """全局记忆保存 OSError 时记录异常但不抛出。"""
        global_dir = tmp_path / "home" / ".codepilot"
        global_dir.mkdir(parents=True, exist_ok=True)
        global_file = global_dir / "memories.json"

        manager = MemoryManager(str(tmp_path))
        manager._global_memories_path = global_file

        def raise_oserror(*args: Any, **kwargs: Any) -> None:
            raise OSError("disk full")

        monkeypatch.setattr("codepilot.memory.manager.atomic_write", raise_oserror)
        with structlog.testing.capture_logs() as cap_logs:
            manager.save_global_memory("测试")
        errors = [e for e in cap_logs if e["log_level"] == "error"]
        assert len(errors) >= 1
        assert any("保存全局记忆失败" in str(e.get("event", "")) for e in errors)

    def test_load_project_memory_oserror_extended(
        self, tmp_path: Any, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """项目记忆读取 OSError 时记录警告并优雅降级。"""
        mem_file = tmp_path / ".codepilot" / "memories.md"
        mem_file.parent.mkdir(parents=True, exist_ok=True)
        mem_file.write_text("- 记忆1", encoding="utf-8")

        def raise_oserror(self: Path, *args: Any, **kwargs: Any) -> str:
            raise OSError("permission denied")

        monkeypatch.setattr(Path, "read_text", raise_oserror)
        with structlog.testing.capture_logs() as cap_logs:
            manager = MemoryManager(str(tmp_path))
        warnings = [e for e in cap_logs if e["log_level"] == "warning"]
        assert any("加载项目记忆失败" in str(e.get("event", "")) for e in warnings)
        assert manager._project_memories == []
