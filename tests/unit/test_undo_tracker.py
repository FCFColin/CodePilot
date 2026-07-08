"""UndoTracker 撤销逻辑单元测试。

从 test_app_context.py 拆分而来，降低单个文件体积。
"""

from __future__ import annotations

import builtins
import os
from pathlib import Path
from typing import Any

import pytest

from codepilot.app import UndoTracker


class TestUndoTracker:
    """UndoTracker 撤销逻辑测试。"""

    def test_undo_empty_stack(self) -> None:
        tracker = UndoTracker()
        success, message = tracker.undo()
        assert success is False
        assert "没有可撤销" in message

    def test_undo_new_file(self, tmp_path: Path) -> None:
        tracker = UndoTracker()
        file_path = tmp_path / "new_file.txt"
        file_path.write_text("content", encoding="utf-8")
        tracker._stack.append((str(file_path), None))
        success, message = tracker.undo()
        assert success is True
        assert "已删除" in message
        assert not file_path.exists()

    def test_undo_restore_content(self, tmp_path: Path) -> None:
        tracker = UndoTracker()
        file_path = tmp_path / "file.txt"
        file_path.write_text("modified", encoding="utf-8")
        tracker._stack.append((str(file_path), "original"))
        success, message = tracker.undo()
        assert success is True
        assert "已恢复" in message
        assert file_path.read_text(encoding="utf-8") == "original"

    def test_undo_os_error(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        tracker = UndoTracker()
        file_path = tmp_path / "file.txt"
        file_path.write_text("content", encoding="utf-8")
        tracker._stack.append((str(file_path), "original"))

        original_open = builtins.open

        def _mock_open(*args: Any, **kwargs: Any) -> Any:
            if len(args) > 0 and isinstance(args[0], str) and "file.txt" in args[0]:
                raise OSError("permission denied")
            return original_open(*args, **kwargs)

        monkeypatch.setattr("builtins.open", _mock_open)
        success, message = tracker.undo()
        assert success is False
        assert "撤销失败" in message

    def test_undo_file_already_deleted(self, tmp_path: Path) -> None:
        tracker = UndoTracker()
        non_existent = str(tmp_path / "gone.txt")
        tracker._stack.append((non_existent, None))
        success, message = tracker.undo()
        assert success is True
        assert "已删除新建" in message

    def test_undo_restores_parent_dir(self, tmp_path: Path) -> None:
        tracker = UndoTracker()
        nested_path = tmp_path / "new_dir" / "file.txt"
        tracker._stack.append((str(nested_path), "content"))
        success, message = tracker.undo()
        assert success is True
        assert nested_path.read_text(encoding="utf-8") == "content"

    def test_read_file_not_exist(self, tmp_path: Path) -> None:
        tracker = UndoTracker()
        result = tracker.read_file(str(tmp_path / "nonexistent.txt"))
        assert result is None

    def test_read_file_with_content(self, tmp_path: Path) -> None:
        tracker = UndoTracker()
        file_path = tmp_path / "file.txt"
        file_path.write_text("hello world", encoding="utf-8")
        result = tracker.read_file(str(file_path))
        assert result == "hello world"

    def test_read_file_os_error(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        tracker = UndoTracker()
        file_path = tmp_path / "file.txt"
        file_path.write_text("content", encoding="utf-8")

        original_open = builtins.open

        def _mock_open(*args: Any, **kwargs: Any) -> Any:
            if len(args) > 0 and isinstance(args[0], str) and "file.txt" in args[0]:
                raise OSError("permission denied")
            return original_open(*args, **kwargs)

        monkeypatch.setattr("builtins.open", _mock_open)
        result = tracker.read_file(str(file_path))
        assert result is None

    def test_mark_turn_start(self) -> None:
        tracker = UndoTracker()
        assert tracker._turn_boundaries == []
        tracker.mark_turn_start()
        assert tracker._turn_boundaries == [0]
        tracker._stack.append(("file1", None))
        tracker.mark_turn_start()
        assert tracker._turn_boundaries == [0, 1]
        tracker._stack.append(("file2", "old"))
        tracker.mark_turn_start()
        assert tracker._turn_boundaries == [0, 1, 2]

    def test_undo_to_turn_basic(self, tmp_path: Path) -> None:
        tracker = UndoTracker()
        tracker.mark_turn_start()
        file1 = tmp_path / "file1.txt"
        file1.write_text("new1", encoding="utf-8")
        tracker._stack.append((str(file1), None))
        tracker.mark_turn_start()
        file2 = tmp_path / "file2.txt"
        file2.write_text("new2", encoding="utf-8")
        tracker._stack.append((str(file2), "old2"))
        tracker.mark_turn_start()
        file3 = tmp_path / "file3.txt"
        file3.write_text("new3", encoding="utf-8")
        tracker._stack.append((str(file3), None))

        undone, failed = tracker.undo_to_turn(1)
        assert undone == 2
        assert failed == 0
        assert not file3.exists()
        assert file2.read_text(encoding="utf-8") == "old2"
        assert file1.exists()
        assert len(tracker._stack) == 1
        assert tracker._turn_boundaries == [0]

    def test_undo_to_turn_no_boundaries(self) -> None:
        tracker = UndoTracker()
        undone, failed = tracker.undo_to_turn(1)
        assert undone == 0
        assert failed == 0

    def test_undo_to_turn_invalid_turn(self) -> None:
        tracker = UndoTracker()
        tracker.mark_turn_start()
        undone, failed = tracker.undo_to_turn(0)
        assert undone == 0
        undone, failed = tracker.undo_to_turn(2)
        assert undone == 0

    def test_undo_to_turn_os_error(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        tracker = UndoTracker()
        tracker.mark_turn_start()
        file1 = tmp_path / "file1.txt"
        file1.write_text("new1", encoding="utf-8")
        tracker._stack.append((str(file1), "old1"))
        tracker.mark_turn_start()
        file2 = tmp_path / "file2.txt"
        file2.write_text("new2", encoding="utf-8")
        tracker._stack.append((str(file2), "old2"))

        original_open = builtins.open

        def _mock_open(*args: Any, **kwargs: Any) -> Any:
            if len(args) > 0 and isinstance(args[0], str) and "file2.txt" in args[0]:
                raise OSError("permission denied")
            return original_open(*args, **kwargs)

        monkeypatch.setattr("builtins.open", _mock_open)
        undone, failed = tracker.undo_to_turn(1)
        assert undone == 0
        assert failed == 1

    def test_undo_to_turn_multi_turn(self, tmp_path: Path) -> None:
        tracker = UndoTracker()
        tracker.mark_turn_start()
        file1 = tmp_path / "file1.txt"
        file1.write_text("content1", encoding="utf-8")
        tracker._stack.append((str(file1), None))
        tracker.mark_turn_start()
        file1.write_text("modified1", encoding="utf-8")
        tracker._stack.append((str(file1), "content1"))
        file2 = tmp_path / "file2.txt"
        file2.write_text("content2", encoding="utf-8")
        tracker._stack.append((str(file2), None))
        tracker.mark_turn_start()
        file2.write_text("modified2", encoding="utf-8")
        tracker._stack.append((str(file2), "content2"))
        file3 = tmp_path / "file3.txt"
        file3.write_text("content3", encoding="utf-8")
        tracker._stack.append((str(file3), None))

        undone, failed = tracker.undo_to_turn(1)
        assert undone == 4
        assert failed == 0
        assert file1.exists()
        assert file1.read_text(encoding="utf-8") == "content1"
        assert not file2.exists()
        assert not file3.exists()
        assert len(tracker._stack) == 1
        assert tracker._turn_boundaries == [0]


class TestUndoToTurnEdgeCases:
    """undo_to_turn 边界情况测试。"""

    def test_undo_to_turn_last_turn_keeps_all(self, tmp_path: Path) -> None:
        tracker = UndoTracker()
        tracker.mark_turn_start()
        file1 = tmp_path / "f1.txt"
        file1.write_text("c1", encoding="utf-8")
        tracker._stack.append((str(file1), None))
        tracker.mark_turn_start()
        file2 = tmp_path / "f2.txt"
        file2.write_text("c2", encoding="utf-8")
        tracker._stack.append((str(file2), None))

        undone, failed = tracker.undo_to_turn(2)
        assert undone == 0
        assert failed == 0
        assert file1.exists()
        assert file2.exists()
        assert len(tracker._stack) == 2

    def test_undo_to_turn_new_file_deletion_os_error(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        tracker = UndoTracker()
        tracker.mark_turn_start()
        tracker.mark_turn_start()
        file1 = tmp_path / "del_target.txt"
        file1.write_text("content", encoding="utf-8")
        tracker._stack.append((str(file1), None))

        original_remove = os.remove

        def _mock_remove(path: str) -> None:
            if "del_target.txt" in str(path):
                raise OSError("permission denied")
            return original_remove(path)

        monkeypatch.setattr(os, "remove", _mock_remove)
        undone, failed = tracker.undo_to_turn(1)
        assert undone == 0
        assert failed == 1
