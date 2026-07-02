from __future__ import annotations

from pathlib import Path

from codepilot.tools._impl.file_read import ReadFileTool


class TestReadFileHappyPath:
    async def test_read_existing_file(self, tmp_path: Path) -> None:
        f = tmp_path / "test.txt"
        f.write_text("hello world", encoding="utf-8")
        tool = ReadFileTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "test.txt"})
        assert result.success
        assert "hello world" in result.data


class TestReadFileErrors:
    async def test_file_not_found(self, tmp_path: Path) -> None:
        tool = ReadFileTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "nonexistent.txt"})
        assert not result.success
