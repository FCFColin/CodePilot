from __future__ import annotations

from pathlib import Path

from codepilot.context.project_instructions import (
    get_loaded_instruction_files,
    load_project_instructions,
)


class TestLoadProjectInstructions:
    def test_no_files_returns_empty(self, tmp_path: Path) -> None:
        result = load_project_instructions(str(tmp_path))
        assert result == ""

    def test_project_root_file_loaded(self, tmp_path: Path) -> None:
        f = tmp_path / "CODEPILOT.md"
        f.write_text("project instruction", encoding="utf-8")
        result = load_project_instructions(str(tmp_path))
        assert "Project Instructions" in result
        assert "project instruction" in result

    def test_override_file_takes_precedence(self, tmp_path: Path) -> None:
        config_dir = tmp_path / ".codepilot"
        config_dir.mkdir()
        override = config_dir / "CODEPILOT.md"
        override.write_text("override instruction", encoding="utf-8")
        result = load_project_instructions(str(tmp_path))
        assert "Override" in result
        assert "override instruction" in result

    def test_empty_file_skipped(self, tmp_path: Path) -> None:
        f = tmp_path / "CODEPILOT.md"
        f.write_text("", encoding="utf-8")
        result = load_project_instructions(str(tmp_path))
        assert result == ""

    def test_whitespace_only_file_skipped(self, tmp_path: Path) -> None:
        f = tmp_path / "CODEPILOT.md"
        f.write_text("   \n  \n", encoding="utf-8")
        result = load_project_instructions(str(tmp_path))
        assert result == ""

    def test_multiple_files_merged(self, tmp_path: Path) -> None:
        config_dir = tmp_path / ".codepilot"
        config_dir.mkdir()
        f1 = tmp_path / "CODEPILOT.md"
        f1.write_text("root instruction", encoding="utf-8")
        f2 = config_dir / "CODEPILOT.md"
        f2.write_text("override instruction", encoding="utf-8")
        result = load_project_instructions(str(tmp_path))
        assert "root instruction" in result
        assert "override instruction" in result


class TestGetLoadedInstructionFiles:
    def test_no_files_returns_empty(self, tmp_path: Path) -> None:
        assert get_loaded_instruction_files(str(tmp_path)) == []

    def test_finds_existing_files(self, tmp_path: Path) -> None:
        f = tmp_path / "CODEPILOT.md"
        f.write_text("content", encoding="utf-8")
        files = get_loaded_instruction_files(str(tmp_path))
        assert len(files) == 1
        assert "CODEPILOT.md" in files[0]
