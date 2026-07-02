"""project_instructions 单元测试。

覆盖：load_project_instructions 多级加载、get_loaded_instruction_files、
不存在的文件、空内容文件、部分层级加载。
"""

from __future__ import annotations

from pathlib import Path

from codepilot.context.project_instructions import (
    get_loaded_instruction_files,
    load_project_instructions,
)


class TestProjectInstructions:
    """项目指令加载。"""

    def test_no_files_found(self, tmp_path: Path) -> None:
        result = load_project_instructions(str(tmp_path))
        assert result == ""

    def test_no_files_empty_list(self, tmp_path: Path) -> None:
        files = get_loaded_instruction_files(str(tmp_path))
        assert files == []

    def test_project_file_only(self, tmp_path: Path) -> None:
        project_file = tmp_path / "CODEPILOT.md"
        project_file.write_text("# Project Guidelines\nDo good work.")
        result = load_project_instructions(str(tmp_path))
        assert "Project Instructions" in result
        assert "Project Guidelines" in result

    def test_override_file_only(self, tmp_path: Path) -> None:
        dot_dir = tmp_path / ".codepilot"
        dot_dir.mkdir()
        override_file = dot_dir / "CODEPILOT.md"
        override_file.write_text("# Override\nUse Python.")
        result = load_project_instructions(str(tmp_path))
        assert "Project Override Instructions" in result
        assert "Use Python" in result

    def test_all_three_levels_combined(self, tmp_path: Path, monkeypatch) -> None:
        home_dir = tmp_path / "home"
        (home_dir / ".codepilot").mkdir(parents=True)
        global_file = home_dir / ".codepilot" / "CODEPILOT.md"
        global_file.write_text("Global rules")
        monkeypatch.setattr(Path, "home", lambda: home_dir)

        project_file = tmp_path / "CODEPILOT.md"
        project_file.write_text("Project rules")

        dot_dir = tmp_path / ".codepilot"
        dot_dir.mkdir()
        override_file = dot_dir / "CODEPILOT.md"
        override_file.write_text("Override rules")

        result = load_project_instructions(str(tmp_path))
        assert "Global Instructions" in result
        assert "Project Instructions" in result
        assert "Project Override Instructions" in result

    def test_empty_content_skipped(self, tmp_path: Path) -> None:
        project_file = tmp_path / "CODEPILOT.md"
        project_file.write_text("   ")
        result = load_project_instructions(str(tmp_path))
        assert result == ""

    def test_get_loaded_files_after_load(self, tmp_path: Path) -> None:
        project_file = tmp_path / "CODEPILOT.md"
        project_file.write_text("content")
        files = get_loaded_instruction_files(str(tmp_path))
        assert len(files) == 1
        assert "CODEPILOT.md" in files[0]

    def test_whitespace_only_skipped(self, tmp_path: Path) -> None:
        project_file = tmp_path / "CODEPILOT.md"
        project_file.write_text("\n\n  \n")
        result = load_project_instructions(str(tmp_path))
        assert result == ""