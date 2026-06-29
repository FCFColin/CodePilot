"""security/defaults.py 单元测试。"""

from __future__ import annotations

import os

from codepilot.security.defaults import (
    REDACTED_PLACEHOLDER,
    SENSITIVE_KEY_PATTERNS,
    default_blocked_paths,
    default_command_blacklist,
    default_command_whitelist,
)


class TestDefaultBlockedPaths:
    def test_basic(self) -> None:
        paths = default_blocked_paths()
        assert isinstance(paths, list)
        assert "/etc" in paths
        assert "/" in paths

    def test_windows_env_paths(self, monkeypatch: object) -> None:
        monkeypatch.setattr(os, "name", "nt")  # type: ignore[attr-defined]
        os.environ["SYSTEMROOT"] = r"C:\Windows"  # noqa: SIM112
        os.environ["PROGRAMFILES"] = r"C:\Program Files"  # noqa: SIM112
        try:
            paths = default_blocked_paths()
            assert r"C:\Windows" in paths
            assert r"C:\Program Files" in paths
        finally:
            os.environ.pop("SYSTEMROOT", None)
            os.environ.pop("PROGRAMFILES", None)


class TestCommandBlacklist:
    def test_basic(self) -> None:
        bl = default_command_blacklist()
        assert "rm -rf /" in bl
        assert "mkfs" in bl
        assert "shutdown" in bl

    def test_windows_entries(self, monkeypatch: object) -> None:
        monkeypatch.setattr(os, "name", "nt")  # type: ignore[attr-defined]
        bl = default_command_blacklist()
        assert "diskpart" in bl
        assert "format " in bl
        assert "del /s" in bl


class TestCommandWhitelist:
    def test_unix(self, monkeypatch: object) -> None:
        monkeypatch.setattr(os, "name", "posix")  # type: ignore[attr-defined]
        wl = default_command_whitelist()
        assert "echo" in wl
        assert "ls" in wl
        assert "cat" in wl

    def test_windows(self, monkeypatch: object) -> None:
        monkeypatch.setattr(os, "name", "nt")  # type: ignore[attr-defined]
        wl = default_command_whitelist()
        assert "echo" in wl
        assert "dir" in wl
        assert "type" in wl


class TestSensitivePatterns:
    def test_contains_key(self) -> None:
        assert "api_key" in SENSITIVE_KEY_PATTERNS
        assert "password" in SENSITIVE_KEY_PATTERNS
        assert "token" in SENSITIVE_KEY_PATTERNS

    def test_placeholder(self) -> None:
        assert REDACTED_PLACEHOLDER == "[REDACTED]"
