"""FileEditTool 单元测试。"""

from __future__ import annotations

from pathlib import Path
from unittest.mock import MagicMock

from codepilot.tools._impl.file_edit import EditFileTool


class TestEditFileHappyPath:
    async def test_search_replace_success(self, tmp_path: Path) -> None:
        f = tmp_path / "test.py"
        f.write_text("old_text", encoding="utf-8")
        tool = EditFileTool(workspace_root=str(tmp_path))
        result = await tool.execute({
            "path": "test.py",
            "old_string": "old_text",
            "new_string": "new_text",
        })
        assert result.success
        assert f.read_text(encoding="utf-8") == "new_text"

    async def test_insert_new_content(self, tmp_path: Path) -> None:
        f = tmp_path / "test.txt"
        f.write_text("first line\nsecond line", encoding="utf-8")
        tool = EditFileTool(workspace_root=str(tmp_path))
        result = await tool.execute({
            "path": "test.txt",
            "old_string": "first line",
            "new_string": "replaced line",
        })
        assert result.success
        content = f.read_text(encoding="utf-8")
        assert "replaced line" in content
        assert "second line" in content


class TestEditFileErrors:
    async def test_old_string_not_found(self, tmp_path: Path) -> None:
        f = tmp_path / "test.txt"
        f.write_text("hello", encoding="utf-8")
        tool = EditFileTool(workspace_root=str(tmp_path))
        result = await tool.execute({
            "path": "test.txt",
            "old_string": "nonexistent",
            "new_string": "replacement",
        })
        assert not result.success

    async def test_sandbox_rejects_path(self, tmp_path: Path) -> None:
        tool = EditFileTool(workspace_root=str(tmp_path))
        mock_sandbox = MagicMock()
        mock_sandbox.validate_path.return_value = MagicMock(
            is_safe=False, reason="blocked"
        )
        result = await tool.execute({
            "path": "../secret.txt",
            "old_string": "old",
            "new_string": "new",
        }, sandbox=mock_sandbox)
        assert not result.success

    async def test_file_not_found(self, tmp_path: Path) -> None:
        tool = EditFileTool(workspace_root=str(tmp_path))
        result = await tool.execute({
            "path": "nonexistent.txt",
            "old_string": "old",
            "new_string": "new",
        })
        assert not result.success

    async def test_empty_old_string_rejected(self, tmp_path: Path) -> None:
        f = tmp_path / "test.txt"
        f.write_text("content", encoding="utf-8")
        tool = EditFileTool(workspace_root=str(tmp_path))
        result = await tool.execute({
            "path": "test.txt",
            "old_string": "",
            "new_string": "new",
        })
        assert not result.success
