"""ShellExecTool 单元测试。

覆盖正常命令执行、超时、交互式命令拒绝、sandbox 黑名单、审批拒绝、
命令注入防护、stderr 捕获、非零退出码、环境变量继承、输出截断、启动失败。
"""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

from codepilot.tools.registry import ToolResult
from codepilot.tools._impl.shell_exec import ShellExecTool

from .conftest import _MockApproval, _MockSandbox


class TestShellExecTool:
    """ShellExecTool 测试：正常/边界/错误路径。"""

    async def test_normal_command(self, tmp_path: Path) -> None:
        """正常命令执行并捕获输出。"""
        tool = ShellExecTool(workspace_root=str(tmp_path))
        result = await tool.execute({"command": "echo hello_codepilot"})
        assert isinstance(result, ToolResult)
        assert result.success
        assert "Exit code: 0" in result.data
        assert "hello_codepilot" in result.data

    async def test_timeout(self, tmp_path: Path) -> None:
        """超时命令被终止并返回超时错误。"""
        tool = ShellExecTool(workspace_root=str(tmp_path))
        result = await tool.execute(
            {
                "command": f'"{sys.executable}" -c "import time; time.sleep(10)"',
                "timeout": 1,
            }
        )
        assert isinstance(result, ToolResult)
        assert not result.success
        assert "timed out" in result.error

    async def test_interactive_rejected(self, tmp_path: Path) -> None:
        """交互式命令被拒绝。"""
        tool = ShellExecTool(workspace_root=str(tmp_path))
        result = await tool.execute({"command": "vim somefile"})
        assert isinstance(result, ToolResult)
        assert not result.success
        assert "interactive" in result.error.lower()

    async def test_chain_blacklist(self, tmp_path: Path) -> None:
        """sandbox 拒绝含黑名单模式的链式命令。"""
        tool = ShellExecTool(workspace_root=str(tmp_path))
        sandbox = _MockSandbox(reject_command_patterns=["rm -rf"])
        result = await tool.execute(
            {"command": "ls && rm -rf /"},
            sandbox=sandbox,
        )
        assert isinstance(result, ToolResult)
        assert not result.success
        assert "validation failed" in result.error

    async def test_approval_rejected(self, tmp_path: Path) -> None:
        """命令审批被拒绝时返回错误。"""
        tool = ShellExecTool(workspace_root=str(tmp_path))
        approval = _MockApproval(approved=False)
        result = await tool.execute(
            {"command": "echo hi"},
            approval=approval,
        )
        assert isinstance(result, ToolResult)
        assert not result.success
        assert "not approved" in result.error


class TestShellExecExtended:
    """ShellExecTool 扩展测试：注入防护、输出捕获、边界路径。"""

    async def test_command_injection_semicolon_extended(self, tmp_path: Path) -> None:
        """sandbox 拒绝含分号的链式命令。"""
        tool = ShellExecTool(workspace_root=str(tmp_path))
        sandbox = _MockSandbox(reject_command_patterns=[";"])
        result = await tool.execute({"command": "echo a; echo b"}, sandbox=sandbox)
        assert isinstance(result, ToolResult)
        assert not result.success
        assert "validation failed" in result.error

    async def test_command_injection_pipe_extended(self, tmp_path: Path) -> None:
        """sandbox 拒绝含管道的链式命令。"""
        tool = ShellExecTool(workspace_root=str(tmp_path))
        sandbox = _MockSandbox(reject_command_patterns=["|"])
        result = await tool.execute({"command": "echo a | cat"}, sandbox=sandbox)
        assert isinstance(result, ToolResult)
        assert not result.success
        assert "validation failed" in result.error

    async def test_command_injection_and_extended(self, tmp_path: Path) -> None:
        """sandbox 拒绝含 && 的链式命令。"""
        tool = ShellExecTool(workspace_root=str(tmp_path))
        sandbox = _MockSandbox(reject_command_patterns=["&&"])
        result = await tool.execute({"command": "echo a && echo b"}, sandbox=sandbox)
        assert isinstance(result, ToolResult)
        assert not result.success
        assert "validation failed" in result.error

    async def test_command_timeout_extended(self, tmp_path: Path) -> None:
        """超时命令被终止并返回超时错误。"""
        tool = ShellExecTool(workspace_root=str(tmp_path))
        result = await tool.execute(
            {
                "command": f'"{sys.executable}" -c "import time; time.sleep(10)"',
                "timeout": 1,
            }
        )
        assert isinstance(result, ToolResult)
        assert not result.success
        assert "timed out" in result.error

    async def test_command_stderr_output_extended(self, tmp_path: Path) -> None:
        """命令写入 stderr 时被正确捕获。"""
        tool = ShellExecTool(workspace_root=str(tmp_path))
        result = await tool.execute(
            {
                "command": (
                    f'"{sys.executable}" -c "import sys; '
                    f"sys.stderr.write('stderr_test_msg')\""
                )
            }
        )
        assert isinstance(result, ToolResult)
        assert result.success
        assert "--- stderr ---" in result.data
        assert "stderr_test_msg" in result.data

    async def test_command_nonzero_exit_extended(self, tmp_path: Path) -> None:
        """命令以非零退出码结束时仍返回成功（exit code 在 data 中）。"""
        tool = ShellExecTool(workspace_root=str(tmp_path))
        result = await tool.execute(
            {"command": f'"{sys.executable}" -c "import sys; sys.exit(3)"'}
        )
        assert isinstance(result, ToolResult)
        assert result.success
        assert "Exit code: 3" in result.data

    async def test_command_env_vars_extended(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """命令能读取继承的环境变量。"""
        monkeypatch.setenv("CODEPILOT_TEST_VAR", "test_value_123")
        tool = ShellExecTool(workspace_root=str(tmp_path))
        result = await tool.execute(
            {
                "command": (
                    f'"{sys.executable}" -c "import os; '
                    f"print(os.environ.get('CODEPILOT_TEST_VAR', 'unset'))\""
                )
            }
        )
        assert isinstance(result, ToolResult)
        assert result.success
        assert "test_value_123" in result.data

    async def test_output_truncation_lines_extended(self, tmp_path: Path) -> None:
        """超过 200 行的输出被截断并标记 [output truncated]。"""
        tool = ShellExecTool(workspace_root=str(tmp_path))
        result = await tool.execute(
            {
                "command": (
                    f'"{sys.executable}" -c "'
                    f'print(chr(10).join(str(i) for i in range(250)))"'
                )
            }
        )
        assert isinstance(result, ToolResult)
        assert result.success
        assert "[output truncated]" in result.data

    async def test_command_start_oserror_extended(self, tmp_path: Path) -> None:
        """工作目录不存在时启动命令失败返回错误。"""
        tool = ShellExecTool(
            workspace_root=str(tmp_path / "nonexistent" / "deep" / "path")
        )
        result = await tool.execute({"command": "echo hi"})
        assert isinstance(result, ToolResult)
        assert not result.success
        assert "starting command" in result.error
