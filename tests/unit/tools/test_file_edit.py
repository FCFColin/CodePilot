"""EditFileTool 单元测试。

覆盖唯一匹配替换、零/多次匹配失败、不存在的文件、审批拒绝、
sandbox 拒绝、权限错误、非 UTF-8 编码、原子写入失败保护。
"""

from __future__ import annotations

from pathlib import Path
from unittest.mock import patch

import pytest

from codepilot_foundation.exceptions import ToolError
from codepilot.tools._impl.file_edit import EditFileTool
from codepilot.tools.registry import ToolResult

from .conftest import _MockApproval, _MockSandbox


class TestEditFileTool:
    """EditFileTool 测试：正常/边界/错误路径。"""

    async def test_unique_match_replace(self, tmp_path: Path) -> None:
        """唯一匹配时成功替换。"""
        file_path = tmp_path / "edit.txt"
        file_path.write_text("foo bar baz", encoding="utf-8")
        tool = EditFileTool(workspace_root=str(tmp_path))
        result = await tool.execute(
            {"path": "edit.txt", "old_string": "bar", "new_string": "qux"}
        )
        assert isinstance(result, ToolResult)
        assert result.success
        assert "File edited" in result.data
        assert file_path.read_text(encoding="utf-8") == "foo qux baz"

    @pytest.mark.parametrize(
        "file_content,old_string,error_keyword",
        [
            pytest.param("foo bar baz", "xyz", "not found", id="zero_match"),
            pytest.param("foo foo foo", "foo", "3 times", id="multiple_match"),
        ],
    )
    async def test_edit_match_failure(
        self, tmp_path: Path, file_content: str, old_string: str, error_keyword: str
    ) -> None:
        """零匹配或多次匹配时返回错误，文件未被修改。"""
        file_path = tmp_path / "edit.txt"
        file_path.write_text(file_content, encoding="utf-8")
        tool = EditFileTool(workspace_root=str(tmp_path))
        result = await tool.execute(
            {"path": "edit.txt", "old_string": old_string, "new_string": "qux"}
        )
        assert isinstance(result, ToolResult)
        assert not result.success
        assert error_keyword in result.error.lower()
        assert file_path.read_text(encoding="utf-8") == file_content

    async def test_edit_nonexistent_file(self, tmp_path: Path) -> None:
        """编辑不存在的文件返回错误。"""
        tool = EditFileTool(workspace_root=str(tmp_path))
        result = await tool.execute(
            {"path": "nope.txt", "old_string": "a", "new_string": "b"}
        )
        assert isinstance(result, ToolResult)
        assert not result.success
        assert "not found" in result.error.lower()

    async def test_edit_approval_rejected(self, tmp_path: Path) -> None:
        """编辑审批被拒绝时返回错误。"""
        file_path = tmp_path / "edit.txt"
        file_path.write_text("foo bar", encoding="utf-8")
        tool = EditFileTool(workspace_root=str(tmp_path))
        approval = _MockApproval(approved=False)
        result = await tool.execute(
            {"path": "edit.txt", "old_string": "foo", "new_string": "baz"},
            approval=approval,
        )
        assert isinstance(result, ToolResult)
        assert not result.success
        assert "not approved" in result.error
        # 文件未被修改
        assert file_path.read_text(encoding="utf-8") == "foo bar"


class TestEditFileToolExtended:
    """EditFileTool 扩展测试：sandbox 拒绝、权限错误、编码、原子写入。"""

    async def test_edit_sandbox_rejected(self, tmp_path: Path) -> None:
        """sandbox 拒绝路径时返回错误，文件未被修改。"""
        file_path = tmp_path / "edit.txt"
        file_path.write_text("foo bar", encoding="utf-8")
        tool = EditFileTool(workspace_root=str(tmp_path))
        sandbox = _MockSandbox(reject_path_patterns=["edit.txt"])
        result = await tool.execute(
            {"path": "edit.txt", "old_string": "foo", "new_string": "baz"},
            sandbox=sandbox,
        )
        assert not result.success
        assert "validation failed" in result.error
        # 文件未被修改
        assert file_path.read_text(encoding="utf-8") == "foo bar"

    async def test_edit_permission_error_on_read(self, tmp_path: Path) -> None:
        """读取文件时遇到 PermissionError 返回错误（OSError 路径）。"""
        file_path = tmp_path / "edit.txt"
        file_path.write_text("foo bar", encoding="utf-8")
        tool = EditFileTool(workspace_root=str(tmp_path))

        with patch.object(
            tool,
            "_read_file",
            side_effect=ToolError("读取文件失败: permission denied"),
        ):
            result = await tool.execute(
                {"path": "edit.txt", "old_string": "foo", "new_string": "baz"},
            )
        assert not result.success
        assert "editing file" in result.error
        assert "permission denied" in result.error

    async def test_edit_non_utf8_content_handled(self, tmp_path: Path) -> None:
        """非 UTF-8 内容的文件仍可编辑（errors='replace' 替换坏字节）。"""
        file_path = tmp_path / "edit.txt"
        file_path.write_bytes(b"foo \xff\xfe bar")
        tool = EditFileTool(workspace_root=str(tmp_path))
        result = await tool.execute(
            {"path": "edit.txt", "old_string": "foo", "new_string": "baz"},
        )
        assert result.success
        # 验证替换成功（坏字节被替换为 U+FFFD）
        content = file_path.read_text(encoding="utf-8", errors="replace")
        assert content.startswith("baz")

    async def test_edit_atomic_write_preserves_original_on_failure(
        self, tmp_path: Path
    ) -> None:
        """写入失败时原文件内容保持不变（原子写入：tempfile + os.replace）。"""
        file_path = tmp_path / "edit.txt"
        original_content = "foo bar"
        file_path.write_text(original_content, encoding="utf-8")
        tool = EditFileTool(workspace_root=str(tmp_path))

        with patch(
            "codepilot.tools._impl.file_edit.os.replace",
            side_effect=OSError("replace failed"),
        ):
            result = await tool.execute(
                {"path": "edit.txt", "old_string": "foo", "new_string": "baz"},
            )
        assert not result.success
        assert "editing file" in result.error
        # 原文件内容未被修改（原子写入保证）
        assert file_path.read_text(encoding="utf-8") == original_content
