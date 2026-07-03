"""UndoTracker 撤销追踪器专项测试。

聚焦既有测试未覆盖的健壮性边界：撤销栈大小上限（_MAX_STACK_SIZE，T15 内存防护）
触发时的最早记录丢弃与轮次边界调整。这是"撤销/恢复"核心体验的边界保障。
"""

from __future__ import annotations

from pathlib import Path

from codepilot_foundation.undo import UndoTracker


class TestUndoStackCap:
    """_push 撤销栈上限行为（T15）。"""

    def test_push_below_cap_keeps_all(self) -> None:
        """未超上限时全部保留。"""
        tracker = UndoTracker()
        for i in range(10):
            tracker.push(f"/p/{i}", None)
        assert len(tracker._stack) == 10

    def test_push_at_cap_does_not_discard(self) -> None:
        """恰好达到上限不丢弃。"""
        tracker = UndoTracker()
        for i in range(UndoTracker._MAX_STACK_SIZE):
            tracker.push(f"/p/{i}", None)
        assert len(tracker._stack) == UndoTracker._MAX_STACK_SIZE

    def test_push_over_cap_discards_oldest(self) -> None:
        """超出上限时丢弃最早的记录，栈长度封顶。"""
        tracker = UndoTracker()
        total = UndoTracker._MAX_STACK_SIZE + 25
        for i in range(total):
            tracker.push(f"/p/{i}", None)
        assert len(tracker._stack) == UndoTracker._MAX_STACK_SIZE
        # 最早的 25 条应被丢弃，栈顶仍是最新一条
        assert tracker._stack[-1][0] == f"/p/{total - 1}"
        # 栈底应为第 25 条（前 25 条已被丢弃）
        assert tracker._stack[0][0] == "/p/25"

    def test_push_over_cap_adjusts_turn_boundaries(self) -> None:
        """溢出时轮次边界整体左移，且不小于 0。"""
        tracker = UndoTracker()
        # 填满到上限
        for i in range(UndoTracker._MAX_STACK_SIZE):
            tracker.push(f"/p/{i}", None)
        # 记录两个轮次边界：一个在 0（会被夹到 0），一个在中部
        tracker._turn_boundaries = [0, 100]
        # 再压入 3 条，触发 3 次溢出丢弃
        for j in range(3):
            tracker.push(f"/extra/{j}", None)
        # 边界整体减 3：0 -> max(0, -3)=0；100 -> 97
        assert tracker._turn_boundaries == [0, 97]
        assert len(tracker._stack) == UndoTracker._MAX_STACK_SIZE

    def test_undo_to_turn_consistent_after_overflow(self, tmp_path: Path) -> None:
        """溢出后 undo_to_turn 仍按调整后的边界一致回退。"""
        tracker = UndoTracker()
        # 第 1 轮：填满到上限（全部为新建占位，撤销时因文件不存在直接成功）
        tracker.mark_turn_start()
        for i in range(UndoTracker._MAX_STACK_SIZE):
            tracker.push(f"{tmp_path}/p_{i}.txt", None)
        # 第 2 轮：真实创建两个文件并入栈
        tracker.mark_turn_start()
        f1 = tmp_path / "real1.txt"
        f1.write_text("x", encoding="utf-8")
        tracker.push(str(f1), None)
        f2 = tmp_path / "real2.txt"
        f2.write_text("y", encoding="utf-8")
        tracker.push(str(f2), None)
        # 此时发生过 2 次溢出（上限后又压入 2 条），第 1 轮边界 0 不变，第 2 轮边界左移
        # 回退到第 1 轮：撤销第 2 轮的两个真实文件
        undone, failed = tracker.undo_to_turn(1)
        assert failed == 0
        assert undone >= 2
        assert not f1.exists()
        assert not f2.exists()
