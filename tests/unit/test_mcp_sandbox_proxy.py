"""MCPSandboxProxy 单元测试。

覆盖：validate_arguments 的路径校验、命令校验、非字符串值跳过、空值跳过。
"""

from __future__ import annotations

from unittest.mock import Mock

from codepilot.mcp.sandbox_proxy import MCPSandboxProxy
from codepilot.security.sandbox import ValidationResult


class _SafeSandbox:
    def validate_path(self, path, operation="read"):
        return ValidationResult(True, "OK")

    def validate_command(self, command):
        return ValidationResult(True, "OK")


class _BlockingSandbox:
    def validate_path(self, path, operation="read"):
        return ValidationResult(False, "path blocked")

    def validate_command(self, command):
        return ValidationResult(False, "command blocked")


class TestMCPSandboxProxy:
    """MCPSandboxProxy 校验逻辑。"""

    def test_valid_path_passes(self) -> None:
        proxy = MCPSandboxProxy(_SafeSandbox())
        result = proxy.validate_arguments("read_tool", {"path": "/workspace/file.txt"})
        assert result.is_safe

    def test_invalid_path_blocked(self) -> None:
        proxy = MCPSandboxProxy(_BlockingSandbox())
        result = proxy.validate_arguments("read_tool", {"path": "/etc/passwd"})
        assert not result.is_safe
        assert "blocked" in result.reason

    def test_valid_command_passes(self) -> None:
        proxy = MCPSandboxProxy(_SafeSandbox())
        result = proxy.validate_arguments("run_tool", {"command": "echo hello"})
        assert result.is_safe

    def test_invalid_command_blocked(self) -> None:
        proxy = MCPSandboxProxy(_BlockingSandbox())
        result = proxy.validate_arguments("run_tool", {"command": "rm -rf /"})
        assert not result.is_safe

    def test_non_string_path_skips(self) -> None:
        proxy = MCPSandboxProxy(_SafeSandbox())
        result = proxy.validate_arguments("tool", {"path": 123})
        assert result.is_safe

    def test_empty_string_path_skips(self) -> None:
        proxy = MCPSandboxProxy(_SafeSandbox())
        result = proxy.validate_arguments("tool", {"path": ""})
        assert result.is_safe

    def test_non_string_command_skips(self) -> None:
        proxy = MCPSandboxProxy(_SafeSandbox())
        result = proxy.validate_arguments("tool", {"command": True})
        assert result.is_safe

    def test_all_path_keys_checked(self) -> None:
        proxy = MCPSandboxProxy(_BlockingSandbox())
        result = proxy.validate_arguments("tool", {"file_path": "/bad"})
        assert not result.is_safe

    def test_all_command_keys_checked(self) -> None:
        proxy = MCPSandboxProxy(_BlockingSandbox())
        result = proxy.validate_arguments("tool", {"cmd": "bad_command"})
        assert not result.is_safe

    def test_missing_keys_returns_safe(self) -> None:
        proxy = MCPSandboxProxy(_BlockingSandbox())
        result = proxy.validate_arguments("tool", {"unrelated_param": "value"})
        assert result.is_safe

    def test_empty_arguments_returns_safe(self) -> None:
        proxy = MCPSandboxProxy(_BlockingSandbox())
        result = proxy.validate_arguments("tool", {})
        assert result.is_safe

    def test_path_validation_short_circuits_command(self) -> None:
        bad_path_sandbox = Mock()
        bad_path_sandbox.validate_path.return_value = ValidationResult(False, "bad path")
        bad_path_sandbox.validate_command.return_value = ValidationResult(True, "OK")
        proxy = MCPSandboxProxy(bad_path_sandbox)
        result = proxy.validate_arguments("tool", {"path": "/bad", "command": "echo hi"})
        assert not result.is_safe
        bad_path_sandbox.validate_command.assert_not_called()