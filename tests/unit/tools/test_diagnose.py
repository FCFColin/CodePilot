"""DiagnoseTool 扩展单元测试。

覆盖依赖缺失、sandbox 拒绝、所有检查通过、linter 超时、
linter 发现问题、路径解析 SecurityError。
"""

from __future__ import annotations

from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

from codepilot_foundation.exceptions import SecurityError
from codepilot.tools._impl.diagnose import DiagnoseTool
from codepilot.tools.registry import ToolResult

from .conftest import _MockSandbox


class TestDiagnoseToolExtended:
    """DiagnoseTool 扩展测试：依赖缺失、配置问题、检查通过、超时。"""

    async def test_linter_missing_dependency(self, tmp_path: Path) -> None:
        """linter 未安装时返回未安装提示（FileNotFoundError 路径）。"""
        file_path = tmp_path / "test.py"
        file_path.write_text("x = 1\n", encoding="utf-8")
        tool = DiagnoseTool(workspace_root=str(tmp_path))

        with patch(
            "codepilot.tools._impl.diagnose.asyncio.create_subprocess_exec",
            side_effect=FileNotFoundError,
        ):
            result = await tool.execute(
                {
                    "error_description": "test error",
                    "file_path": str(file_path),
                    "run_linter": True,
                }
            )
        assert result.success
        assert "⚠️ ruff: 未安装" in result.data

    async def test_sandbox_rejection(self, tmp_path: Path) -> None:
        """sandbox 拒绝路径时返回错误（路径校验失败路径）。"""
        tool = DiagnoseTool(workspace_root=str(tmp_path))
        sandbox = _MockSandbox(reject_path_patterns=[".."])
        result = await tool.execute(
            {
                "error_description": "test error",
                "file_path": "../escape.py",
                "run_linter": False,
            },
            sandbox=sandbox,
        )
        assert not result.success
        assert "路径校验失败" in result.error

    async def test_all_checks_passing(self, tmp_path: Path) -> None:
        """所有检查通过时返回成功结果（linter exit code 0）。"""
        file_path = tmp_path / "clean.py"
        file_path.write_text("x = 1\n", encoding="utf-8")
        tool = DiagnoseTool(workspace_root=str(tmp_path))

        mock_proc = MagicMock()
        mock_proc.returncode = 0
        mock_proc.communicate = AsyncMock(return_value=(b"", b""))

        with patch(
            "codepilot.tools._impl.diagnose.asyncio.create_subprocess_exec",
            return_value=mock_proc,
        ):
            result = await tool.execute(
                {
                    "error_description": "test error",
                    "file_path": str(file_path),
                    "run_linter": True,
                }
            )
        assert result.success
        assert "✅ 文件存在" in result.data
        assert "✅ ruff: 无问题" in result.data

    async def test_linter_timeout(self, tmp_path: Path) -> None:
        """linter 超时时返回超时提示（TimeoutError 路径）。"""
        file_path = tmp_path / "test.py"
        file_path.write_text("x = 1\n", encoding="utf-8")
        tool = DiagnoseTool(workspace_root=str(tmp_path))

        mock_proc = MagicMock()

        with (
            patch(
                "codepilot.tools._impl.diagnose.asyncio.create_subprocess_exec",
                return_value=mock_proc,
            ),
            patch(
                "codepilot.tools._impl.diagnose.asyncio.wait_for",
                side_effect=TimeoutError,
            ),
        ):
            result = await tool.execute(
                {
                    "error_description": "test error",
                    "file_path": str(file_path),
                    "run_linter": True,
                }
            )
        assert result.success
        assert "⏰ ruff: 超时" in result.data

    async def test_linter_finds_issues(self, tmp_path: Path) -> None:
        """linter 发现问题时返回问题详情（exit code 非 0 路径）。"""
        file_path = tmp_path / "test.py"
        file_path.write_text("x = 1\n", encoding="utf-8")
        tool = DiagnoseTool(workspace_root=str(tmp_path))

        mock_proc = MagicMock()
        mock_proc.returncode = 1
        mock_proc.communicate = AsyncMock(
            return_value=(b"test.py:1:1 F841 unused variable", b"")
        )

        with patch(
            "codepilot.tools._impl.diagnose.asyncio.create_subprocess_exec",
            return_value=mock_proc,
        ):
            result = await tool.execute(
                {
                    "error_description": "test error",
                    "file_path": str(file_path),
                    "run_linter": True,
                }
            )
        assert result.success
        assert "❌ ruff (exit code 1)" in result.data
        assert "F841" in result.data

    async def test_security_error_on_path_resolution(self, tmp_path: Path) -> None:
        """路径解析抛出 SecurityError 时返回错误提示。"""
        tool = DiagnoseTool(workspace_root=str(tmp_path))

        with patch(
            "codepilot.tools._impl.diagnose.resolve_workspace_path",
            side_effect=SecurityError("path escapes workspace"),
        ):
            result = await tool.execute(
                {
                    "error_description": "test error",
                    "file_path": "../escape.py",
                    "run_linter": False,
                }
            )
        assert result.success
        assert "❌ 路径校验失败" in result.data
