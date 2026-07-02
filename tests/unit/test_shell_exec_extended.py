"""Shell 执行补充测试：沙箱、超时、执行失败路径。"""

from __future__ import annotations

from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

from codepilot.tools._impl.shell_exec import ShellExecTool


class TestShellExecSandbox:
    async def test_sandbox_rejects_command(self) -> None:
        tool = ShellExecTool(workspace_root="/fake")
        mock_sandbox = MagicMock()
        mock_sandbox.validate_command.return_value = MagicMock(
            is_safe=False, reason="blocked command"
        )
        result = await tool._execute(
            {"command": "rm -rf /", "timeout": 10},
            sandbox=mock_sandbox,
        )
        assert not result.success
        assert "blocked command" in result.error

    async def test_sandbox_validates_path(self, tmp_path: Path) -> None:
        tool = ShellExecTool(workspace_root=str(tmp_path))
        mock_result = MagicMock()
        mock_result.is_safe = True
        mock_result.reason = ""
        mock_sandbox = MagicMock()
        mock_sandbox.validate_command.return_value = mock_result
        with patch("asyncio.create_subprocess_exec") as mock_exec:
            mock_proc = AsyncMock()
            mock_proc.returncode = 0
            mock_proc.communicate.return_value = (b"output", b"")
            mock_exec.return_value = mock_proc
            result = await tool._execute(
                {"command": "echo hello", "timeout": 10},
                sandbox=mock_sandbox,
            )
            assert result.success


class TestShellExecApproval:
    async def test_approval_required_and_denied(self) -> None:
        tool = ShellExecTool(
            workspace_root="/fake", require_approval_for=["shell_exec"]
        )
        mock_sandbox = MagicMock()
        mock_sandbox.validate_command.return_value = MagicMock(is_safe=True, reason="")
        mock_approval = AsyncMock()
        mock_approval.request_approval.return_value = False

        result = await tool._execute(
            {"command": "echo hello", "timeout": 10},
            sandbox=mock_sandbox,
            approval=mock_approval,
        )
        assert not result.success
        assert "approved" in result.error.lower() or "approved" in result.error


class TestShellExecErrors:
    async def test_command_timeout(self) -> None:
        tool = ShellExecTool(workspace_root="/fake")
        with patch("asyncio.create_subprocess_exec") as mock_exec:
            mock_proc = AsyncMock()
            mock_proc.returncode = None
            mock_proc.communicate.side_effect = TimeoutError
            mock_exec.return_value = mock_proc
            result = await tool._execute({"command": "sleep 100", "timeout": 1})
            assert not result.success

    async def test_exec_failure(self) -> None:
        tool = ShellExecTool(workspace_root="/fake")
        with patch("asyncio.create_subprocess_exec") as mock_exec:
            mock_proc = AsyncMock()
            mock_proc.returncode = 1
            mock_proc.communicate.return_value = (b"", b"error occurred")
            mock_exec.return_value = mock_proc
            result = await tool._execute({"command": "false", "timeout": 10})
            assert not result.success or "Exit code: 1" in result.data

    async def test_subprocess_create_failure(self) -> None:
        tool = ShellExecTool(workspace_root="/fake")
        with patch("asyncio.create_subprocess_exec") as mock_exec:
            mock_exec.side_effect = OSError("command not found")
            result = await tool._execute({"command": "nonexistent", "timeout": 10})
            assert not result.success
