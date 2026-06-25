"""文件操作撤销追踪器 UndoTracker。

包装文件写入/编辑工具，在执行前记录文件原内容，支持 /undo 与按轮次回退
（/rollback）。从 app.py 抽出以收敛组合根的体量（见 docs/roadmap.md）。
"""

from __future__ import annotations

import os


class UndoTracker:
    """文件操作撤销追踪器。

    包装 WriteFileTool 和 EditFileTool 的 execute 方法，
    在执行前记录文件原内容，支持 /undo 命令恢复。
    支持按轮次回退文件变更（/rollback 命令）。
    """

    # T15：撤销栈大小上限，防止无限制内存增长
    _MAX_STACK_SIZE = 500

    def __init__(self) -> None:
        # 操作栈：[(abs_path, old_content_or_None), ...]
        # old_content 为 None 表示文件原本不存在（新建）
        self._stack: list[tuple[str, str | None]] = []
        # 轮次边界：_turn_boundaries[i] 表示第 i 轮开始时 _stack 的长度
        # 即 _stack[:_turn_boundaries[i]] 的操作属于第 i 轮之前
        self._turn_boundaries: list[int] = []

    def _push(self, abs_path: str, old_content: str | None) -> None:
        """压入一条撤销记录，超出上限时丢弃最早的记录。"""
        self._stack.append((abs_path, old_content))
        if len(self._stack) > self._MAX_STACK_SIZE:
            # 丢弃最早的记录并调整轮次边界
            self._stack.pop(0)
            self._turn_boundaries = [max(0, b - 1) for b in self._turn_boundaries]

    def mark_turn_start(self) -> None:
        """标记新一轮开始，记录当前栈长度作为轮次边界。

        在每次 agent_loop.run() 之前调用。
        """
        self._turn_boundaries.append(len(self._stack))

    def undo(self) -> tuple[bool, str]:
        """撤销最近一次文件操作。

        Returns:
            (success, message) 元组。
        """
        if not self._stack:
            return False, "没有可撤销的文件操作"
        abs_path, old_content = self._stack.pop()
        try:
            if old_content is None:
                # 文件原本不存在：删除
                if os.path.isfile(abs_path):
                    os.remove(abs_path)
                    return True, f"已删除新建的文件: {abs_path}"
                return True, f"文件已不存在: {abs_path}"
            # 恢复原内容
            parent = os.path.dirname(abs_path)
            if parent and not os.path.isdir(parent):
                os.makedirs(parent, exist_ok=True)
            with open(abs_path, "w", encoding="utf-8") as f:
                f.write(old_content)
            return True, f"已恢复文件: {abs_path}"
        except OSError as e:
            return False, f"撤销失败: {e}"

    def undo_to_turn(self, target_turn: int) -> tuple[int, int]:
        """撤销从目标轮次之后的所有文件操作。

        Args:
            target_turn: 目标轮次号（1-based），保留该轮次及之前的操作。

        Returns:
            (undone_count, failed_count) 元组。
        """
        if not self._turn_boundaries:
            return 0, 0

        # target_turn 是 1-based，_turn_boundaries 索引是 0-based
        # _turn_boundaries[i] = 第 i+1 轮开始时的栈长度
        # 保留到第 target_turn 轮 = 保留到第 target_turn+1 轮开始时的栈长度
        if target_turn < 1 or target_turn > len(self._turn_boundaries):
            return 0, 0

        # 如果 target_turn == len(_turn_boundaries)，说明是最后一轮，保留全部
        if target_turn < len(self._turn_boundaries):
            keep_length = self._turn_boundaries[target_turn]
        else:
            keep_length = len(self._stack)

        # 从栈末尾开始撤销，直到栈长度等于 keep_length
        undone_count = 0
        failed_count = 0
        while len(self._stack) > keep_length:
            abs_path, old_content = self._stack.pop()
            try:
                if old_content is None:
                    if os.path.isfile(abs_path):
                        os.remove(abs_path)
                else:
                    parent = os.path.dirname(abs_path)
                    if parent and not os.path.isdir(parent):
                        os.makedirs(parent, exist_ok=True)
                    with open(abs_path, "w", encoding="utf-8") as f:
                        f.write(old_content)
                undone_count += 1
            except OSError:
                failed_count += 1

        # 截断轮次边界：只保留到 target_turn
        self._turn_boundaries = self._turn_boundaries[:target_turn]

        return undone_count, failed_count

    def _read_file(self, abs_path: str) -> str | None:
        """读取文件内容，不存在返回 None。

        Args:
            abs_path: 文件绝对路径。

        Returns:
            文件内容，不存在时返回 None。
        """
        if not os.path.isfile(abs_path):
            return None
        try:
            with open(abs_path, encoding="utf-8", errors="replace") as f:
                return f.read()
        except OSError:
            return None


__all__ = ["UndoTracker"]
