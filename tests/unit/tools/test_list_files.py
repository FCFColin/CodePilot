"""ListFilesTool 单元测试。

覆盖目录树结构、深度限制、空目录、忽略目录、sandbox 拒绝、
深嵌套、截断、OSError 处理、绝对路径输入。
"""

from __future__ import annotations

from pathlib import Path
from unittest.mock import patch

import pytest

from codepilot.tools._impl.list_files import ListFilesTool
from codepilot.tools.registry import ToolResult

from .conftest import _MockSandbox


class TestListFilesTool:
    """ListFilesTool 测试：正常/边界/错误路径。"""

    async def test_tree_structure(self, tmp_path: Path) -> None:
        """正常目录树结构输出。"""
        (tmp_path / "file1.txt").write_text("a", encoding="utf-8")
        (tmp_path / "file2.py").write_text("b", encoding="utf-8")
        (tmp_path / "subdir").mkdir()
        (tmp_path / "subdir" / "nested.txt").write_text("c", encoding="utf-8")
        tool = ListFilesTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "."})
        assert isinstance(result, ToolResult)
        assert result.success
        assert "Listed" in result.data
        assert "file1.txt" in result.data
        assert "file2.py" in result.data
        assert "subdir/" in result.data
        assert "nested.txt" in result.data

    async def test_depth_limit(self, tmp_path: Path) -> None:
        """深度限制生效，深层文件不显示。"""
        (tmp_path / "a").mkdir()
        (tmp_path / "a" / "b").mkdir()
        (tmp_path / "a" / "b" / "deep.txt").write_text("x", encoding="utf-8")
        tool = ListFilesTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": ".", "max_depth": 1})
        assert isinstance(result, ToolResult)
        assert result.success
        assert "a/" in result.data
        # depth=1 时不应显示 deep.txt
        assert "deep.txt" not in result.data

    async def test_empty_dir(self, tmp_path: Path) -> None:
        """空目录返回空提示。"""
        tool = ListFilesTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "."})
        assert isinstance(result, ToolResult)
        assert result.success
        assert "0 entries" in result.data
        assert "empty" in result.data.lower()

    async def test_ignore_dirs(self, tmp_path: Path) -> None:
        """忽略目录被过滤。"""
        (tmp_path / "normal.txt").write_text("a", encoding="utf-8")
        (tmp_path / "__pycache__").mkdir()
        (tmp_path / "__pycache__" / "cache.pyc").write_text("x", encoding="utf-8")
        tool = ListFilesTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "."})
        assert isinstance(result, ToolResult)
        assert result.success
        assert "normal.txt" in result.data
        assert "__pycache__" not in result.data


class TestListFilesToolExtended:
    """ListFilesTool 扩展测试：空目录、深嵌套、忽略、深度限制、不存在。"""

    async def test_empty_directory_returns_empty_hint(self, tmp_path: Path) -> None:
        """空目录返回 0 entries 提示。"""
        tool = ListFilesTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "."})
        assert result.success
        assert "0 entries" in result.data
        assert "empty" in result.data.lower()

    async def test_deep_nesting_5_plus_levels(self, tmp_path: Path) -> None:
        """5+ 层嵌套目录正确显示。"""
        current = tmp_path
        for i in range(6):
            current = current / f"level{i}"
            current.mkdir()
            (current / "file.txt").write_text("x", encoding="utf-8")
        tool = ListFilesTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": ".", "max_depth": 10})
        assert result.success
        assert "level0/" in result.data
        assert "level5/" in result.data

    async def test_ignore_git_directory(self, tmp_path: Path) -> None:
        """.git 目录被默认忽略。"""
        (tmp_path / "normal.txt").write_text("a", encoding="utf-8")
        (tmp_path / ".git").mkdir()
        (tmp_path / ".git" / "config").write_text("x", encoding="utf-8")
        tool = ListFilesTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "."})
        assert result.success
        assert "normal.txt" in result.data
        assert ".git" not in result.data

    async def test_ignore_pycache_directory(self, tmp_path: Path) -> None:
        """__pycache__ 目录被默认忽略。"""
        (tmp_path / "app.py").write_text("a", encoding="utf-8")
        (tmp_path / "__pycache__").mkdir()
        (tmp_path / "__pycache__" / "app.cpython-311.pyc").write_text(
            "x", encoding="utf-8"
        )
        tool = ListFilesTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "."})
        assert result.success
        assert "app.py" in result.data
        assert "__pycache__" not in result.data

    async def test_max_depth_limit_hides_deep_entries(self, tmp_path: Path) -> None:
        """max_depth 限制深层目录显示。"""
        (tmp_path / "a").mkdir()
        (tmp_path / "a" / "b").mkdir()
        (tmp_path / "a" / "b" / "c").mkdir()
        (tmp_path / "a" / "b" / "c" / "deep.txt").write_text("x", encoding="utf-8")
        tool = ListFilesTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": ".", "max_depth": 2})
        assert result.success
        assert "a/" in result.data
        assert "b/" in result.data
        # depth=2 时不应显示 deep.txt（在第 3 层）
        assert "deep.txt" not in result.data

    async def test_nonexistent_directory_returns_empty(self, tmp_path: Path) -> None:
        """不存在的目录返回空提示（非错误）。"""
        tool = ListFilesTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "nonexistent_dir"})
        assert result.success
        assert "0 entries" in result.data

    async def test_sandbox_rejected(self, tmp_path: Path) -> None:
        """sandbox 拒绝路径时返回错误。"""
        (tmp_path / "file.txt").write_text("a", encoding="utf-8")
        tool = ListFilesTool(workspace_root=str(tmp_path))
        sandbox = _MockSandbox(reject_path_patterns=["blocked"])
        result = await tool.execute({"path": "blocked_dir"}, sandbox=sandbox)
        assert not result.success
        assert "validation failed" in result.error

    async def test_truncation_at_max_entries(self, tmp_path: Path) -> None:
        """超过 200 个条目时截断显示。"""
        for i in range(210):
            (tmp_path / f"file_{i:03d}.txt").write_text("x", encoding="utf-8")
        tool = ListFilesTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": ".", "max_depth": 1})
        assert result.success
        assert "more entries" in result.data

    async def test_oserror_on_build_tree_handled(self, tmp_path: Path) -> None:
        """_build_tree 抛出 OSError 时返回错误。"""
        (tmp_path / "file.txt").write_text("a", encoding="utf-8")
        tool = ListFilesTool(workspace_root=str(tmp_path))
        with patch.object(
            tool,
            "_build_tree",
            side_effect=OSError("io error"),
        ):
            result = await tool.execute({"path": "."})
        assert not result.success
        assert "listing files" in result.error

    async def test_absolute_path_input(self, tmp_path: Path) -> None:
        """绝对路径输入正确解析。"""
        (tmp_path / "file.txt").write_text("a", encoding="utf-8")
        tool = ListFilesTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": str(tmp_path)})
        assert result.success
        assert "file.txt" in result.data
