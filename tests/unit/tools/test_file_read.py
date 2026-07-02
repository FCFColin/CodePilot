"""ReadFileTool 单元测试。

覆盖正常读取、边界情况（空文件、超长内容、Unicode）、
二进制文件跳过、大文件截断、不存在的文件、sandbox 拒绝。
"""

from __future__ import annotations

from pathlib import Path

import pytest

from codepilot.tools._impl.file_read import ReadFileTool
from codepilot.tools.registry import ToolResult

from .conftest import _MockSandbox, _count_numbered_lines


class TestReadFileTool:
    """ReadFileTool 测试：正常/边界/错误路径。"""

    @pytest.mark.parametrize(
        "content,expected_lines",
        [
            ("line1\nline2\n", 3),  # 末尾换行产生空行
            ("single line", 1),
            ("", 1),  # 空文件仍输出 1 个空行号
            ("a\nb\nc", 3),  # 无末尾换行
        ],
    )
    async def test_read_normal_file(
        self, tmp_path: Path, content: str, expected_lines: int
    ) -> None:
        """正常读取文件，验证行号格式与行数。"""
        file_path = tmp_path / "test.txt"
        file_path.write_text(content, encoding="utf-8")
        tool = ReadFileTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "test.txt"})
        assert isinstance(result, ToolResult)
        assert result.success
        assert result.data.startswith("Read file: test.txt")
        assert _count_numbered_lines(result.data) == expected_lines

    @pytest.mark.parametrize(
        "content,description,expect_success",
        [
            ("", "empty file", True),
            ("x" * 100000, "very long content", True),
            ("Hello 世界 🌍", "unicode content", True),
        ],
        ids=["empty", "long", "unicode"],
    )
    async def test_read_file_various_contents(
        self, tmp_path: Path, content: str, description: str, expect_success: bool
    ) -> None:
        """各种内容类型的文件读取：空文件、超长内容、Unicode。"""
        file_path = tmp_path / "test.txt"
        file_path.write_text(content, encoding="utf-8")
        tool = ReadFileTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "test.txt"})
        assert isinstance(result, ToolResult)
        assert result.success == expect_success

    @pytest.mark.parametrize(
        "binary_content,description",
        [
            pytest.param(b"\x00\x01\x02", "pure_binary", id="pure_binary"),
            pytest.param(b"hello\x00world", "mixed_binary", id="mixed_binary"),
        ],
    )
    async def test_read_binary_file_skipped(
        self, tmp_path: Path, binary_content: bytes, description: str
    ) -> None:
        """二进制文件（含 \x00）被跳过，返回错误。"""
        file_path = tmp_path / "binary.bin"
        file_path.write_bytes(binary_content)
        tool = ReadFileTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "binary.bin"})
        assert isinstance(result, ToolResult)
        assert not result.success
        assert "binary" in result.error.lower()

    async def test_read_large_file_truncated(self, tmp_path: Path) -> None:
        """超过 100KB 的文件被截断。"""
        file_path = tmp_path / "large.txt"
        content = "a" * (101 * 1024)
        file_path.write_text(content, encoding="utf-8")
        tool = ReadFileTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "large.txt"})
        assert isinstance(result, ToolResult)
        assert result.success
        assert "truncated" in result.data

    async def test_read_nonexistent_file(self, tmp_path: Path) -> None:
        """读取不存在的文件返回错误。"""
        tool = ReadFileTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "nonexistent.txt"})
        assert isinstance(result, ToolResult)
        assert not result.success
        assert "not found" in result.error.lower()

    async def test_read_sandbox_rejected(self, tmp_path: Path) -> None:
        """sandbox 拒绝路径时返回错误。"""
        file_path = tmp_path / "test.txt"
        file_path.write_text("hello", encoding="utf-8")
        tool = ReadFileTool(workspace_root=str(tmp_path))
        sandbox = _MockSandbox(reject_path_patterns=["test.txt"])
        result = await tool.execute({"path": "test.txt"}, sandbox=sandbox)
        assert isinstance(result, ToolResult)
        assert not result.success
        assert "validation failed" in result.error
