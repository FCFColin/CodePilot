"""UndoTracker 补充单元测试。

覆盖现有测试未覆盖的：_restore 静态方法、undo 的各种路径、
undo_to_turn 边界条件、read_file 的边缘情况。
"""

from __future__ import annotations

from pathlib import Path

from codepilot_foundation.undo import UndoTracker


class TestRestore:
    """_restore 静态方法。"""

    def test_restore_existing_file(self, tmp_path: Path) -> None:
        f = tmp_path / "test.txt"
        f.write_text("new content")
        result = UndoTracker._restore(str(f), "old content")
        assert result
        assert f.read_text("utf-8") == "old content"

    def test_restore_new_file_deletes(self, tmp_path: Path) -> None:
        f = tmp_path / "new.txt"
        f.write_text("content")
        result = UndoTracker._restore(str(f), None)
        assert result
        assert not f.exists()

    def test_restore_new_file_not_exists(self, tmp_path: Path) -> None:
        f = tmp_path / "never_created.txt"
        result = UndoTracker._restore(str(f), None)
        assert result

    def test_restore_creates_parent_dirs(self, tmp_path: Path) -> None:
        f = tmp_path / "sub" / "deep" / "file.txt"
        result = UndoTracker._restore(str(f), "content")
        assert result
        assert f.read_text("utf-8") == "content"

    def test_restore_oserror_returns_false(self) -> None:
        result = UndoTracker._restore("", "content")
        assert not result


class TestUndo:
    """undo 方法。"""

    def test_undo_empty_stack(self) -> None:
        tracker = UndoTracker()
        success, msg = tracker.undo()
        assert not success
        assert "没有可撤销" in msg

    def test_undo_restore_file(self, tmp_path: Path) -> None:
        tracker = UndoTracker()
        f = tmp_path / "test.txt"
        f.write_text("old")
        tracker.push(str(f), "old")
        f.write_text("new")
        success, msg = tracker.undo()
        assert success
        assert "已恢复" in msg
        assert f.read_text("utf-8") == "old"

    def test_undo_delete_new_file(self, tmp_path: Path) -> None:
        tracker = UndoTracker()
        f = tmp_path / "new.txt"
        f.write_text("content")
        tracker.push(str(f), None)
        success, msg = tracker.undo()
        assert success
        assert "已删除" in msg
        assert not f.exists()

    def test_undo_failed(self, tmp_path: Path) -> None:
        tracker = UndoTracker()
        tracker.push("", "content")
        success, msg = tracker.undo()
        assert not success
        assert "撤销失败" in msg


class TestUndoToTurn:
    """undo_to_turn 方法。"""

    def test_no_turn_boundaries(self, tmp_path: Path) -> None:
        tracker = UndoTracker()
        undone, failed = tracker.undo_to_turn(1)
        assert undone == 0
        assert failed == 0

    def test_invalid_turn_index(self, tmp_path: Path) -> None:
        tracker = UndoTracker()
        tracker.mark_turn_start()
        undone, failed = tracker.undo_to_turn(0)
        assert undone == 0
        undone, failed = tracker.undo_to_turn(99)
        assert undone == 0

    def test_undo_to_turn_undoes_correct_items(self, tmp_path: Path) -> None:
        tracker = UndoTracker()
        tracker.mark_turn_start()
        f1 = tmp_path / "f1.txt"
        f1.write_text("v1")
        tracker.push(str(f1), "v1")
        tracker.mark_turn_start()
        f2 = tmp_path / "f2.txt"
        f2.write_text("v2")
        tracker.push(str(f2), "v2")
        f1.write_text("modified")
        tracker.push(str(f1), "v1")
        undone, failed = tracker.undo_to_turn(1)
        assert undone == 2
        assert failed == 0

    def test_undo_to_last_turn_preserves_all(self, tmp_path: Path) -> None:
        tracker = UndoTracker()
        tracker.mark_turn_start()
        f1 = tmp_path / "f1.txt"
        f1.write_text("v1")
        tracker.push(str(f1), "v1")
        undone, failed = tracker.undo_to_turn(1)
        assert undone == 0


class TestReadFile:
    """read_file 方法。"""

    def test_read_existing_file(self, tmp_path: Path) -> None:
        tracker = UndoTracker()
        f = tmp_path / "test.txt"
        f.write_text("hello")
        content = tracker.read_file(str(f))
        assert content == "hello"

    def test_read_nonexistent_file(self, tmp_path: Path) -> None:
        tracker = UndoTracker()
        content = tracker.read_file(str(tmp_path / "missing.txt"))
        assert content is None

    def test_read_directory(self, tmp_path: Path) -> None:
        tracker = UndoTracker()
        content = tracker.read_file(str(tmp_path))
        assert content is None


class TestMarkTurnStart:
    """mark_turn_start 方法。"""

    def test_records_current_stack_length(self) -> None:
        tracker = UndoTracker()
        assert tracker._turn_boundaries == []
        tracker.mark_turn_start()
        assert tracker._turn_boundaries == [0]
        tracker.push("/p/f1.txt", "old")
        tracker.mark_turn_start()
        assert tracker._turn_boundaries == [0, 1]