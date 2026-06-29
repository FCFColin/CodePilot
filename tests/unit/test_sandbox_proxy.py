"""Tests for MCPSandboxProxy (CX02)."""

from __future__ import annotations

import pytest

from codepilot.mcp.sandbox_proxy import MCPSandboxProxy
from codepilot.security.sandbox import Sandbox


@pytest.fixture
def sandbox(tmp_path):
    return Sandbox(workspace_root=str(tmp_path), blocked_paths=[])


@pytest.fixture
def proxy(sandbox):
    return MCPSandboxProxy(sandbox)


class TestMCPSandboxProxy:
    def test_safe_path_passes(self, proxy, tmp_path):
        (tmp_path / "safe.txt").write_text("hello")
        assert proxy.validate_arguments("t", {"path": "safe.txt"}).is_safe

    def test_path_traversal_blocked(self, proxy):
        assert not proxy.validate_arguments(
            "t", {"path": "../../../etc/passwd"}
        ).is_safe

    def test_unsafe_command_blocked(self, proxy):
        assert not proxy.validate_arguments("t", {"command": "rm -rf /"}).is_safe

    def test_safe_command_passes(self, proxy):
        assert proxy.validate_arguments("t", {"command": "ls -la"}).is_safe

    def test_no_path_or_command_passes(self, proxy):
        assert proxy.validate_arguments("t", {"query": "hello"}).is_safe

    def test_empty_string_ignored(self, proxy):
        assert proxy.validate_arguments("t", {"path": ""}).is_safe

    def test_non_string_ignored(self, proxy):
        assert proxy.validate_arguments("t", {"path": 123}).is_safe

    def test_file_key_validated(self, proxy):
        assert not proxy.validate_arguments("t", {"file": "/etc/shadow"}).is_safe

    def test_cmd_key_validated(self, proxy):
        assert not proxy.validate_arguments("t", {"cmd": "rm -rf /"}).is_safe
