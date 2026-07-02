from __future__ import annotations

import re
from pathlib import Path
from unittest.mock import MagicMock

from codepilot.tools._impl.search_code import SearchCodeTool


class TestSearchCodeExecute:
    async def test_basic_search_finds_match(self, tmp_path: Path) -> None:
        f = tmp_path / "test.py"
        f.write_text("def hello(): pass\n", encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        result = await tool._execute({"pattern": "hello"})
        assert result.success
        assert "test.py:1:" in result.data
        assert "hello" in result.data

    async def test_no_match_returns_zero(self, tmp_path: Path) -> None:
        (tmp_path / "file.py").write_text("abc", encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        result = await tool._execute({"pattern": "xyz"})
        assert result.success
        assert "0 matches" in result.data

    async def test_path_too_long(self) -> None:
        tool = SearchCodeTool(workspace_root="/fake")
        result = await tool._execute({"pattern": "test", "path": "a" * 1001})
        assert not result.success
        assert "path too long" in result.error

    async def test_invalid_regex(self, tmp_path: Path) -> None:
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        result = await tool._execute({"pattern": "[invalid"})
        assert not result.success
        assert "invalid regex" in result.error

    async def test_sandbox_rejects_path(self, tmp_path: Path) -> None:
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        mock_sandbox = MagicMock()
        mock_sandbox.validate_path.return_value = MagicMock(
            is_safe=False, reason="blocked"
        )
        result = await tool._execute(
            {"pattern": "test", "path": "."},
            sandbox=mock_sandbox,
        )
        assert not result.success

    async def test_search_binary_file_skipped(self, tmp_path: Path) -> None:
        f = tmp_path / "data.bin"
        f.write_bytes(b"\x00\x01\x02\x03")
        (tmp_path / "text.py").write_text("hello", encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        result = await tool._execute({"pattern": "."})
        assert result.success
        assert "data.bin" not in result.data


class TestSearchCodePagination:
    async def test_max_results_respected(self, tmp_path: Path) -> None:
        content = "\n".join([f"line{i}: hello" for i in range(100)])
        (tmp_path / "big.py").write_text(content, encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        result = await tool._execute({"pattern": "hello", "max_results": 10})
        assert result.success
        lines = result.data.strip().split("\n")
        assert "more matches" in result.data
        assert len(lines) < 30  # header + matches + truncated message


class TestSearchCodeWalkAndSearch:
    def test_skips_ignored_dirs(self, tmp_path: Path) -> None:
        (tmp_path / ".git" / "config").parent.mkdir(parents=True)
        (tmp_path / ".git" / "config").write_text("hello", encoding="utf-8")
        (tmp_path / "src" / "main.py").parent.mkdir(parents=True)
        (tmp_path / "src" / "main.py").write_text("hello", encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        matches: list[str] = []
        tool._walk_and_search(
            str(tmp_path), ".", re.compile("hello"), ["*.py"], matches, 100
        )
        assert any("src" in m for m in matches)
        assert not any(".git" in m for m in matches)

    def test_include_pattern_filters(self, tmp_path: Path) -> None:
        (tmp_path / "code.py").write_text("hello", encoding="utf-8")
        (tmp_path / "readme.md").write_text("hello", encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        matches: list[str] = []
        tool._walk_and_search(
            str(tmp_path), ".", re.compile("hello"), ["*.py"], matches, 100
        )
        assert any("code.py" in m for m in matches)
        assert not any("readme.md" in m for m in matches)

    def test_empty_include_matches_all(self, tmp_path: Path) -> None:
        (tmp_path / "a.dat").write_text("hello", encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        matches: list[str] = []
        tool._walk_and_search(
            str(tmp_path), ".", re.compile("hello"), [], matches, 100
        )
        assert any("a.dat" in m for m in matches)

    def test_recursive_search(self, tmp_path: Path) -> None:
        (tmp_path / "a" / "b" / "c.py").parent.mkdir(parents=True)
        (tmp_path / "a" / "b" / "c.py").write_text("found", encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        matches: list[str] = []
        tool._walk_and_search(
            str(tmp_path), ".", re.compile("found"), ["*.py"], matches, 100
        )
        assert any("c.py" in m for m in matches)

    def test_non_existent_dir_returns_empty(self) -> None:
        tool = SearchCodeTool(workspace_root="/fake")
        matches: list[str] = []
        tool._walk_and_search("/nonexistent", ".", re.compile("."), [], matches, 100)
        assert matches == []

    def test_collect_limit_stops_early(self, tmp_path: Path) -> None:
        for i in range(5):
            (tmp_path / f"f{i}.py").write_text("hello\n", encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        matches: list[str] = []
        tool._walk_and_search(
            str(tmp_path), ".", re.compile("hello"), ["*.py"], matches, 3
        )
        assert len(matches) == 3


class TestSearchFile:
    def test_binary_file_skipped(self, tmp_path: Path) -> None:
        f = tmp_path / "data.bin"
        f.write_bytes(b"\x00\x01\x02")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        matches: list[str] = []
        tool._search_file(str(f), "data.bin", re.compile(b".".decode()), matches, 100)
        assert matches == []

    def test_regex_match_adds_result(self, tmp_path: Path) -> None:
        f = tmp_path / "test.txt"
        f.write_text("line1: hello\nline2: world\n", encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        matches: list[str] = []
        tool._search_file(str(f), "test.txt", re.compile("hello"), matches, 100)
        assert matches == ["test.txt:1:line1: hello"]

    def test_no_match_adds_nothing(self, tmp_path: Path) -> None:
        f = tmp_path / "test.txt"
        f.write_text("abc\n", encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        matches: list[str] = []
        tool._search_file(str(f), "test.txt", re.compile("xyz"), matches, 100)
        assert matches == []

    def test_nonexistent_file_skipped(self) -> None:
        tool = SearchCodeTool(workspace_root="/fake")
        matches: list[str] = []
        tool._search_file("/nonexistent", "f", re.compile("."), matches, 100)
        assert matches == []

    def test_collect_limit_stops(self, tmp_path: Path) -> None:
        f = tmp_path / "test.txt"
        f.write_text("a\nb\nc\nd\n", encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        matches: list[str] = []
        tool._search_file(str(f), "test.txt", re.compile("."), matches, 2)
        assert len(matches) == 2
