"""WriteFileTool 单元测试。

覆盖正常写入、自动创建父目录、sandbox 拒绝路径逃逸、审批流程。
"""

from __future__ import annotations

from pathlib import Path

import pytest

from codepilot.tools._impl.file_write import WriteFileTool
from codepilot.tools.registry import ToolResult

from .conftest import _MockApproval, _MockSandbox


class TestWriteFileTool:
    """WriteFileTool 测试：正常/边界/错误路径。"""

    async def test_write_normal(self, tmp_path: Path) -> None:
        """正常写入文件。"""
        tool = WriteFileTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "out.txt", "content": "hello\nworld\n"})
        assert isinstance(result, ToolResult)
        assert result.success
        assert "File written" in result.data
        assert (tmp_path / "out.txt").read_text(encoding="utf-8") == "hello\nworld\n"

    async def test_write_creates_parent_dir(self, tmp_path: Path) -> None:
        """写入时自动创建父目录。"""
        tool = WriteFileTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "sub/dir/out.txt", "content": "nested"})
        assert isinstance(result, ToolResult)
        assert result.success
        assert "File written" in result.data
        nested_path = tmp_path / "sub" / "dir" / "out.txt"
        assert nested_path.read_text(encoding="utf-8") == "nested"

    async def test_write_path_escape_rejected(self, tmp_path: Path) -> None:
        """sandbox 拒绝路径逃逸（.. 路径）。"""
        tool = WriteFileTool(workspace_root=str(tmp_path))
        sandbox = _MockSandbox(reject_path_patterns=[".."])
        result = await tool.execute(
            {"path": "../escape.txt", "content": "evil"},
            sandbox=sandbox,
        )
        assert isinstance(result, ToolResult)
        assert not result.success
        assert "validation failed" in result.error
        # 确保文件未被写入
        assert not (tmp_path.parent / "escape.txt").exists()

    @pytest.mark.parametrize(
        "approved,expect_success",
        [
            pytest.param(False, False, id="rejected"),
            pytest.param(True, True, id="approved"),
        ],
    )
    async def test_write_approval(
        self, tmp_path: Path, approved: bool, expect_success: bool
    ) -> None:
        """审批结果决定写入是否执行。"""
        tool = WriteFileTool(workspace_root=str(tmp_path))
        approval = _MockApproval(approved=approved)
        result = await tool.execute(
            {"path": "out.txt", "content": "data"},
            approval=approval,
        )
        assert isinstance(result, ToolResult)
        assert result.success == expect_success
        if expect_success:
            assert "File written" in result.data
            assert len(approval.calls) == 1
            assert approval.calls[0][0] == "file_write"
        else:
            assert "not approved" in result.error
            assert not (tmp_path / "out.txt").exists()
