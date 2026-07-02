from __future__ import annotations

from pathlib import Path
from unittest.mock import MagicMock

from codepilot.tools._impl.list_files import ListFilesTool


class TestListFiles:
    async def test_list_root_directory(self, tmp_path: Path) -> None:
        (tmp_path / "a.py").write_text("", encoding="utf-8")
        (tmp_path / "b.py").write_text("", encoding="utf-8")
        tool = ListFilesTool(workspace_root=str(tmp_path))
        result = await tool._execute({"path": "."})
        assert result.success
        assert "a.py" in result.data
        assert "b.py" in result.data

    async def test_path_too_long(self) -> None:
        tool = ListFilesTool(workspace_root="/fake")
        result = await tool._execute({"path": "a" * 1001})
        assert not result.success
        assert "path too long" in result.error

    async def test_sandbox_rejects_path(self, tmp_path: Path) -> None:
        tool = ListFilesTool(workspace_root=str(tmp_path))
        mock_sandbox = MagicMock()
        mock_sandbox.validate_path.return_value = MagicMock(
            is_safe=False, reason="blocked"
        )
        result = await tool._execute({"path": "../secret"}, sandbox=mock_sandbox)
        assert not result.success

    async def test_max_depth_limits_recursion(self, tmp_path: Path) -> None:
        (tmp_path / "a" / "b" / "c" / "d.py").parent.mkdir(parents=True)
        (tmp_path / "a" / "b" / "c" / "d.py").write_text("", encoding="utf-8")
        tool = ListFilesTool(workspace_root=str(tmp_path))
        result_shallow = await tool._execute({"path": ".", "max_depth": 1})
        result_deep = await tool._execute({"path": ".", "max_depth": 5})
        assert "d.py" not in result_shallow.data
        assert "d.py" in result_deep.data

    async def test_ignore_dirs(self, tmp_path: Path) -> None:
        (tmp_path / ".git" / "config").parent.mkdir(parents=True)
        (tmp_path / ".git" / "config").write_text("", encoding="utf-8")
        (tmp_path / "src" / "main.py").parent.mkdir(parents=True)
        (tmp_path / "src" / "main.py").write_text("", encoding="utf-8")
        tool = ListFilesTool(workspace_root=str(tmp_path))
        result = await tool._execute({"path": ".", "ignore": [".git"]})
        assert ".git" not in result.data
        assert "main.py" in result.data
