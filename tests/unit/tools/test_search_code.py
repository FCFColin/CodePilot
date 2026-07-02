"""SearchCodeTool 单元测试。

覆盖正则匹配、glob 过滤、零结果、无效正则、二进制文件跳过、
正则注入安全、大文件搜索、多文件类型过滤、sandbox 拒绝、结果截断、
OSError 处理、忽略目录。
"""

from __future__ import annotations

from pathlib import Path
from unittest.mock import patch

import pytest

from codepilot.tools.registry import ToolResult
from codepilot.tools._impl.search_code import SearchCodeTool

from .conftest import _MockSandbox


class TestSearchCodeTool:
    """SearchCodeTool 测试：正常/边界/错误路径。"""

    async def test_regex_match(self, tmp_path: Path) -> None:
        """正则匹配返回正确结果。"""
        (tmp_path / "a.py").write_text("def foo():\n    pass\n", encoding="utf-8")
        (tmp_path / "b.py").write_text("def bar():\n    return 1\n", encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        result = await tool.execute({"pattern": "def \\w+"})
        assert isinstance(result, ToolResult)
        assert result.success
        assert "Found" in result.data
        assert "a.py" in result.data
        assert "b.py" in result.data
        assert "def foo" in result.data
        assert "def bar" in result.data

    async def test_fnmatch_filter(self, tmp_path: Path) -> None:
        """include glob 过滤文件类型。"""
        (tmp_path / "a.py").write_text("target_line\n", encoding="utf-8")
        (tmp_path / "b.txt").write_text("target_line\n", encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        result = await tool.execute({"pattern": "target", "include": "*.py"})
        assert isinstance(result, ToolResult)
        assert result.success
        assert "a.py" in result.data
        # b.txt 被 include 过滤掉
        assert "b.txt" not in result.data

    async def test_zero_results(self, tmp_path: Path) -> None:
        """无匹配时返回 0 结果。"""
        (tmp_path / "a.py").write_text("hello world\n", encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        result = await tool.execute({"pattern": "nonexistent_pattern_xyz"})
        assert isinstance(result, ToolResult)
        assert result.success
        assert "0 matches" in result.data

    async def test_invalid_regex(self, tmp_path: Path) -> None:
        """无效正则返回错误。"""
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        result = await tool.execute({"pattern": "[invalid"})
        assert isinstance(result, ToolResult)
        assert not result.success
        assert "regex" in result.error.lower()

    async def test_search_skips_binary(self, tmp_path: Path) -> None:
        """搜索跳过二进制文件。"""
        (tmp_path / "a.py").write_text("target_line\n", encoding="utf-8")
        (tmp_path / "b.bin").write_bytes(b"target\x00binary")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        result = await tool.execute({"pattern": "target"})
        assert isinstance(result, ToolResult)
        assert result.success
        assert "a.py" in result.data
        assert "b.bin" not in result.data


class TestSearchCodeToolExtended:
    """SearchCodeTool 扩展测试：正则注入、空结果、大文件、文件类型。"""

    async def test_regex_injection_safe(self, tmp_path: Path) -> None:
        """恶意正则模式（贪婪嵌套）不会导致崩溃。"""
        (tmp_path / "a.py").write_text("hello world\n", encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        result = await tool.execute({"pattern": ".*.*.*.*"})
        assert result.success
        assert "Found" in result.data

    async def test_empty_results_message(self, tmp_path: Path) -> None:
        """无匹配时返回 0 结果提示。"""
        (tmp_path / "a.py").write_text("hello world\n", encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        result = await tool.execute({"pattern": "nonexistent_pattern_xyz_12345"})
        assert result.success
        assert "0 matches" in result.data

    async def test_large_file_search_completes(self, tmp_path: Path) -> None:
        """大文件搜索正常完成（10000 行）。"""
        file_path = tmp_path / "large.py"
        content = "\n".join(f"line {i}" for i in range(10000))
        file_path.write_text(content, encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        result = await tool.execute({"pattern": "line 5000"})
        assert result.success
        assert "line 5000" in result.data
        assert "large.py" in result.data

    async def test_invalid_regex_returns_error(self, tmp_path: Path) -> None:
        """无效正则返回错误。"""
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        result = await tool.execute({"pattern": "[unclosed"})
        assert not result.success
        assert "regex" in result.error.lower()

    async def test_multiple_file_type_filter(self, tmp_path: Path) -> None:
        """多种文件类型 include 过滤。"""
        (tmp_path / "a.py").write_text("target_line\n", encoding="utf-8")
        (tmp_path / "b.js").write_text("target_line\n", encoding="utf-8")
        (tmp_path / "c.txt").write_text("target_line\n", encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        result = await tool.execute({"pattern": "target", "include": "*.py,*.js"})
        assert result.success
        assert "a.py" in result.data
        assert "b.js" in result.data
        # c.txt 被 include 过滤掉
        assert "c.txt" not in result.data

    async def test_sandbox_rejected(self, tmp_path: Path) -> None:
        """sandbox 拒绝路径时返回错误。"""
        (tmp_path / "a.py").write_text("hello\n", encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        sandbox = _MockSandbox(reject_path_patterns=["blocked"])
        result = await tool.execute(
            {"pattern": "hello", "path": "blocked_dir"},
            sandbox=sandbox,
        )
        assert not result.success
        assert "validation failed" in result.error

    async def test_truncation_at_max_results(self, tmp_path: Path) -> None:
        """超过 max_results 时截断显示。"""
        file_path = tmp_path / "a.py"
        content = "\n".join(f"target_line_{i}" for i in range(60))
        file_path.write_text(content, encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        result = await tool.execute({"pattern": "target_line", "max_results": 50})
        assert result.success
        assert "more matches" in result.data

    async def test_oserror_on_search_handled(self, tmp_path: Path) -> None:
        """_search 抛出 OSError 时返回错误。"""
        (tmp_path / "a.py").write_text("hello\n", encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        with patch.object(
            tool,
            "_search",
            side_effect=OSError("io error"),
        ):
            result = await tool.execute({"pattern": "hello"})
        assert not result.success
        assert "searching code" in result.error

    async def test_ignore_pycache_directory(self, tmp_path: Path) -> None:
        """__pycache__ 目录被搜索忽略。"""
        (tmp_path / "a.py").write_text("target_line\n", encoding="utf-8")
        (tmp_path / "__pycache__").mkdir()
        (tmp_path / "__pycache__" / "cache.py").write_text(
            "target_line\n", encoding="utf-8"
        )
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        result = await tool.execute({"pattern": "target"})
        assert result.success
        assert "a.py" in result.data
        # __pycache__ 下的文件不应出现
        assert "cache.py" not in result.data

    async def test_ignore_git_directory(self, tmp_path: Path) -> None:
        """.git 目录被搜索忽略。"""
        (tmp_path / "a.py").write_text("target_line\n", encoding="utf-8")
        (tmp_path / ".git").mkdir()
        (tmp_path / ".git" / "config.py").write_text("target_line\n", encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        result = await tool.execute({"pattern": "target"})
        assert result.success
        assert "a.py" in result.data
        assert "config.py" not in result.data
