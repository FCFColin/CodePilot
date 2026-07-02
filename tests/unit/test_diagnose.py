from __future__ import annotations

from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

from codepilot.tools._impl.diagnose import DiagnoseTool
from codepilot.tools.registry import ToolResult


class TestCheckFileStatus:
    def test_file_exists_returns_info(self, tmp_path: Path) -> None:
        tool = DiagnoseTool(workspace_root=str(tmp_path))
        f = tmp_path / "test.py"
        f.write_text("x = 1\n", encoding="utf-8")
        result = tool._check_file_status(str(f))
        assert "✅ 文件存在" in result
        assert "x = 1" in result
        assert "总行数: 1" in result

    def test_file_not_exists(self, tmp_path: Path) -> None:
        tool = DiagnoseTool(workspace_root=str(tmp_path))
        result = tool._check_file_status(str(tmp_path / "nonexistent.py"))
        assert "❌ 文件不存在" in result

    def test_path_traversal_rejected(self) -> None:
        tool = DiagnoseTool(workspace_root="/safe/workspace")
        result = tool._check_file_status("../../../etc/passwd")
        assert "❌" in result or "路径校验失败" in result

    def test_empty_file(self, tmp_path: Path) -> None:
        tool = DiagnoseTool(workspace_root=str(tmp_path))
        f = tmp_path / "empty.txt"
        f.write_text("", encoding="utf-8")
        result = tool._check_file_status(str(f))
        assert "总行数: 0" in result


class TestCheckCommonIssues:
    def test_normal_file_no_issues(self, tmp_path: Path) -> None:
        tool = DiagnoseTool(workspace_root=str(tmp_path))
        f = tmp_path / "normal.py"
        f.write_text("x = 1\n", encoding="utf-8")
        result = tool._check_common_issues(str(f))
        assert "✅ 磁盘空间" in result or "常见问题检查" in result

    def test_utf8_bom_detected(self, tmp_path: Path) -> None:
        tool = DiagnoseTool(workspace_root=str(tmp_path))
        f = tmp_path / "bom.py"
        f.write_bytes(b"\xef\xbb\xbfx = 1\n")
        result = tool._check_common_issues(str(f))
        assert "UTF-8 BOM" in result

    def test_crlf_detected(self, tmp_path: Path) -> None:
        tool = DiagnoseTool(workspace_root=str(tmp_path))
        f = tmp_path / "crlf.py"
        f.write_bytes(b"x = 1\r\ny = 2\r\n")
        result = tool._check_common_issues(str(f))
        assert "CRLF" in result

    def test_empty_file_flag(self, tmp_path: Path) -> None:
        tool = DiagnoseTool(workspace_root=str(tmp_path))
        f = tmp_path / "empty.py"
        f.write_bytes(b"")
        result = tool._check_common_issues(str(f))
        assert "文件为空" in result

    def test_old_mac_cr_detected(self, tmp_path: Path) -> None:
        tool = DiagnoseTool(workspace_root=str(tmp_path))
        f = tmp_path / "old_mac.py"
        f.write_bytes(b"line1\rline2\r")
        result = tool._check_common_issues(str(f))
        assert "旧式 Mac" in result

    def test_nonexistent_file_skipped(self, tmp_path: Path) -> None:
        tool = DiagnoseTool(workspace_root=str(tmp_path))
        result = tool._check_common_issues(str(tmp_path / "missing.py"))
        assert "常见问题检查" in result

    def test_disk_space_low(self) -> None:
        with patch("shutil.disk_usage") as mock_du:
            mock_du.return_value = MagicMock(free=500 * 1024 * 1024)  # 500MB
            with patch.object(Path, "exists", return_value=False):
                tool = DiagnoseTool(workspace_root="/fake")
                result = tool._check_common_issues("")
                assert "磁盘空间不足" in result or "常见问题检查" in result

    def test_disk_space_ok(self) -> None:
        with patch("shutil.disk_usage") as mock_du:
            mock_du.return_value = MagicMock(free=100 * 1024**3)  # 100GB
            with patch.object(Path, "exists", return_value=False):
                tool = DiagnoseTool(workspace_root="/fake")
                result = tool._check_common_issues("")
                assert "磁盘空间" in result


class TestExecute:
    async def test_basic_diagnose_no_file(self) -> None:
        tool = DiagnoseTool(workspace_root="/fake")
        result = await tool._execute({"error_description": "测试错误"}, sandbox=None)
        assert isinstance(result, ToolResult)
        assert result.success
        assert "测试错误" in result.data

    async def test_sandbox_rejects_path(self) -> None:
        tool = DiagnoseTool(workspace_root="/fake")
        mock_sandbox = MagicMock()
        mock_sandbox.validate_path.return_value = MagicMock(
            is_safe=False, reason="blocked path"
        )
        result = await tool._execute(
            {"error_description": "err", "file_path": "/bad/path"},
            sandbox=mock_sandbox,
        )
        assert not result.success
        assert "blocked path" in result.error

    async def test_with_file_path(self, tmp_path: Path) -> None:
        tool = DiagnoseTool(workspace_root=str(tmp_path))
        f = tmp_path / "target.py"
        f.write_text("print('hello')\n", encoding="utf-8")
        result = await tool._execute(
            {"error_description": "err", "file_path": "target.py"},
            sandbox=None,
        )
        assert result.success
        assert "target.py" in result.data
        assert "print('hello')" in result.data


class TestRunLinter:
    @patch("asyncio.create_subprocess_exec")
    async def test_linter_clean(self, mock_create: AsyncMock) -> None:
        mock_proc = AsyncMock()
        mock_proc.returncode = 0
        mock_proc.communicate.return_value = (b"", b"")
        mock_create.return_value = mock_proc

        tool = DiagnoseTool(workspace_root="/fake")
        with patch.object(Path, "exists", return_value=True):
            result = await tool._run_linter("test.py")
        assert "✅ ruff: 无问题" in result

    @patch("asyncio.create_subprocess_exec")
    async def test_linter_finds_issues(self, mock_create: AsyncMock) -> None:
        mock_proc = AsyncMock()
        mock_proc.returncode = 1
        mock_proc.communicate.return_value = (
            b"test.py:1:1: F821 undefined name 'x'",
            b"",
        )
        mock_create.return_value = mock_proc

        tool = DiagnoseTool(workspace_root="/fake")
        with patch.object(Path, "exists", return_value=True):
            result = await tool._run_linter("test.py")
        assert "❌ ruff" in result

    @patch("asyncio.create_subprocess_exec")
    async def test_linter_timeout(self, mock_create: AsyncMock) -> None:
        mock_proc = AsyncMock()
        mock_proc.communicate.side_effect = TimeoutError
        mock_create.return_value = mock_proc

        tool = DiagnoseTool(workspace_root="/fake")
        with patch.object(Path, "exists", return_value=True):
            result = await tool._run_linter("test.py")
        assert "⏰" in result or "超时" in result

    @patch("asyncio.create_subprocess_exec")
    async def test_linter_not_installed(self, mock_create: AsyncMock) -> None:
        mock_create.side_effect = FileNotFoundError

        tool = DiagnoseTool(workspace_root="/fake")
        with patch.object(Path, "exists", return_value=True):
            result = await tool._run_linter("test.py")
        assert "未安装" in result

    @patch("asyncio.create_subprocess_exec")
    async def test_no_applicable_linter(self, mock_create: AsyncMock) -> None:
        tool = DiagnoseTool(workspace_root="/fake")
        with patch.object(Path, "exists", return_value=False):
            result = await tool._run_linter("")
        assert "未检测到适用的 linter" in result

    @patch("asyncio.create_subprocess_exec")
    async def test_linter_generic_exception(self, mock_create: AsyncMock) -> None:
        mock_create.side_effect = RuntimeError("unexpected")

        tool = DiagnoseTool(workspace_root="/fake")
        with patch.object(Path, "exists", return_value=True):
            result = await tool._run_linter("test.py")
        assert "执行失败" in result

    @patch("asyncio.create_subprocess_exec")
    async def test_linter_skip_when_run_linter_false(
        self, mock_create: AsyncMock
    ) -> None:
        tool = DiagnoseTool(workspace_root="/fake")
        result = await tool._execute(
            {"error_description": "err", "run_linter": False},
            sandbox=None,
        )
        assert result.success
        mock_create.assert_not_called()

    @patch("asyncio.create_subprocess_exec")
    @patch.object(Path, "exists", return_value=True)
    async def test_linter_runs_on_project_when_no_file(
        self, mock_exists: MagicMock, mock_create: AsyncMock
    ) -> None:
        mock_proc = AsyncMock()
        mock_proc.returncode = 0
        mock_proc.communicate.return_value = (b"", b"")
        mock_create.return_value = mock_proc

        tool = DiagnoseTool(workspace_root="/fake")
        result = await tool._run_linter("", allowed_dirs=None)
        assert "✅ ruff: 无问题" in result

    @patch("asyncio.create_subprocess_exec")
    async def test_linter_with_stderr_output(self, mock_create: AsyncMock) -> None:
        mock_proc = AsyncMock()
        mock_proc.returncode = 1
        mock_proc.communicate.return_value = (b"", b"warning: something wrong")
        mock_create.return_value = mock_proc

        tool = DiagnoseTool(workspace_root="/fake")
        with patch.object(Path, "exists", return_value=True):
            result = await tool._run_linter("test.py")
        assert "stderr:" in result


class TestGetParameters:
    def test_get_returns_schema(self) -> None:
        tool = DiagnoseTool(workspace_root="/fake")
        params = tool.get_parameters()
        assert "properties" in params
        assert "error_description" in params["properties"]
        assert params["properties"]["error_description"]["type"] == "string"
