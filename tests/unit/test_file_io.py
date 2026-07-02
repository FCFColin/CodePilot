from __future__ import annotations

from pathlib import Path
from unittest.mock import MagicMock

from codepilot.tools._impl.file_read import ReadFileTool
from codepilot.tools._impl.file_write import WriteFileTool


class TestWriteFile:
    async def test_write_new_file(self, tmp_path: Path) -> None:
        tool = WriteFileTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "new.txt", "content": "hello"})
        assert result.success
        assert (tmp_path / "new.txt").read_text(encoding="utf-8") == "hello"

    async def test_overwrite_existing(self, tmp_path: Path) -> None:
        f = tmp_path / "existing.txt"
        f.write_text("old", encoding="utf-8")
        tool = WriteFileTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "existing.txt", "content": "new"})
        assert result.success
        assert f.read_text(encoding="utf-8") == "new"

    async def test_sandbox_rejects(self, tmp_path: Path) -> None:
        tool = WriteFileTool(workspace_root=str(tmp_path))
        mock_sandbox = MagicMock()
        mock_sandbox.validate_path.return_value = MagicMock(is_safe=False, reason="blocked")
        result = await tool.execute({"path": "test.txt", "content": "x"}, sandbox=mock_sandbox)
        assert not result.success


class TestReadFile:
    async def test_read_existing(self, tmp_path: Path) -> None:
        f = tmp_path / "test.txt"
        f.write_text("content", encoding="utf-8")
        tool = ReadFileTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "test.txt"})
        assert result.success
        assert "content" in result.data

    async def test_file_not_found(self, tmp_path: Path) -> None:
        tool = ReadFileTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "missing.txt"})
        assert not result.success