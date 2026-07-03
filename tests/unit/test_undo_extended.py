"""UndoTracker 扩展测试 - 覆盖遗漏的边界情况与错误路径。"""

from __future__ import annotations

import os
from pathlib import Path

import pytest

from codepilot_foundation.undo import UndoTracker


class TestUndoRestore:
    """_restore 静态方法测试。"""

    def test_restore_new_file_removes_it(self, tmp_path: Path) -> None:
        f = tmp_path / "new.txt"
        f.write_text("content", encoding="utf-8")
        assert UndoTracker._restore(str(f), None) is True
        assert not f.exists()

    def test_restore_new_file_does_not_exist(self, tmp_path: Path) -> None:
        f = tmp_path / "nonexistent.txt"
        assert UndoTracker._restore(str(f), None) is True

    def test_restore_existing_file(self, tmp_path: Path) -> None:
        f = tmp_path / "existing.txt"
        f.write_text("new content", encoding="utf-8")
        assert UndoTracker._restore(str(f), "old content") is True
        assert f.read_text(encoding="utf-8") == "old content"

    def test_restore_creates_parent_dir(self, tmp_path: Path) -> None:
        f = tmp_path / "sub" / "restored.txt"
        assert UndoTracker._restore(str(f), "content") is True
        assert f.read_text(encoding="utf-8") == "content"

    def test_restore_oserror_returns_false(self, monkeypatch: pytest.MonkeyPatch) -> None:
        def _mock_open(*args, **kwargs):
            raise OSError("permission denied")
        monkeypatch.setattr("builtins.open", _mock_open)
        assert UndoTracker._restore("/nonexistent/path/file.txt", "content") is False


class TestUndoEdgeCases:
    """UndoTracker 各种边界情况。"""

    def test_undo_empty_stack(self) -> None:
        tracker = UndoTracker()
        success, msg = tracker.undo()
        assert success is False
        assert "没有可撤销" in msg

    def test_undo_restore_failure(self, monkeypatch: pytest.MonkeyPatch) -> None:
        tracker = UndoTracker()
        tracker.push("/nonexistent/path/file.txt", "content")
        def _mock_restore(*args, **kwargs):
            return False
        monkeypatch.setattr(UndoTracker, "_restore", _mock_restore)
        success, msg = tracker.undo()
        assert success is False
        assert "撤销失败" in msg

    def test_undo_new_file(self, tmp_path: Path) -> None:
        tracker = UndoTracker()
        f = tmp_path / "new_file.txt"
        f.write_text("temp", encoding="utf-8")
        tracker.push(str(f), None)
        success, msg = tracker.undo()
        assert success is True
        assert "已删除新建" in msg
        assert not f.exists()

    def test_undo_existing_file(self, tmp_path: Path) -> None:
        tracker = UndoTracker()
        f = tmp_path / "existing_file.txt"
        f.write_text("new content", encoding="utf-8")
        tracker.push(str(f), "old content")
        success, msg = tracker.undo()
        assert success is True
        assert "已恢复文件" in msg
        assert f.read_text(encoding="utf-8") == "old content"


class TestUndoToTurn:
    """undo_to_turn 各种边界情况。"""

    def test_undo_to_turn_no_boundaries(self) -> None:
        tracker = UndoTracker()
        undone, failed = tracker.undo_to_turn(1)
        assert undone == 0
        assert failed == 0

    def test_undo_to_turn_invalid_target(self) -> None:
        tracker = UndoTracker()
        tracker.mark_turn_start()
        tracker.push("/p1", "old")
        undone, failed = tracker.undo_to_turn(0)
        assert undone == 0
        assert failed == 0

    def test_undo_to_turn_target_above_max(self) -> None:
        tracker = UndoTracker()
        tracker.mark_turn_start()
        tracker.push("/p1", "old")
        undone, failed = tracker.undo_to_turn(99)
        assert undone == 0
        assert failed == 0

    def test_undo_to_turn_target_last_turn(self, tmp_path: Path) -> None:
        tracker = UndoTracker()
        tracker.mark_turn_start()
        f = tmp_path / "f1.txt"
        f.write_text("v1", encoding="utf-8")
        tracker.push(str(f), "v0")
        # target_turn == len(_turn_boundaries)：保留全部
        undone, failed = tracker.undo_to_turn(1)
        assert undone == 0
        assert failed == 0
        assert f.read_text(encoding="utf-8") == "v1"

    def test_undo_to_turn_restore_failure(self, monkeypatch: pytest.MonkeyPatch) -> None:
        tracker = UndoTracker()
        tracker.mark_turn_start()
        tracker.push("/p1", "old")
        tracker.push("/p2", "old2")
        tracker.mark_turn_start()
        tracker.push("/p3", "old3")
        def _mock_restore(*args, **kwargs):
            return False
        monkeypatch.setattr(UndoTracker, "_restore", _mock_restore)
        undone, failed = tracker.undo_to_turn(1)
        assert undone == 0
        assert failed == 2


class TestReadFile:
    """read_file 方法测试。"""

    def test_read_file_exists(self, tmp_path: Path) -> None:
        f = tmp_path / "test.txt"
        f.write_text("hello", encoding="utf-8")
        tracker = UndoTracker()
        content = tracker.read_file(str(f))
        assert content == "hello"

    def test_read_file_not_exists(self, tmp_path: Path) -> None:
        tracker = UndoTracker()
        content = tracker.read_file(str(tmp_path / "nonexistent.txt"))
        assert content is None

    def test_read_file_oserror_returns_none(self, monkeypatch: pytest.MonkeyPatch) -> None:
        def _mock_open(*args, **kwargs):
            raise OSError("no access")
        monkeypatch.setattr("builtins.open", _mock_open)
        tracker = UndoTracker()
        content = tracker.read_file("C:\\nonexistent\\file.txt")
        assert content is None


class TestMarkTurnStart:
    """mark_turn_start 方法测试。"""

    def test_mark_turn_start_empty(self) -> None:
        tracker = UndoTracker()
        tracker.mark_turn_start()
        assert tracker._turn_boundaries == [0]

    def test_mark_turn_start_after_push(self) -> None:
        tracker = UndoTracker()
        tracker.push("/p1", "old")
        tracker.mark_turn_start()
        assert tracker._turn_boundaries == [1]