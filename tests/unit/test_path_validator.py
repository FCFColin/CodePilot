"""_path_validator 模块单元测试。

覆盖：validate_path 的各种路径条件、_is_subpath/_is_path_allowed/_check_sensitive_path。
通过 tmp_path 隔离文件系统，mock audit_logger 避免 side effect。
"""

from __future__ import annotations

import os
from pathlib import Path
from unittest.mock import Mock

import pytest

from codepilot_foundation.exceptions import SecurityError
from codepilot.security._path_validator import (
    ValidationResult,
    validate_path,
)

_VALIDATION_OK = "OK"


@pytest.fixture
def workspace(tmp_path: Path) -> str:
    d = tmp_path / "workspace"
    d.mkdir()
    return str(d)


@pytest.fixture
def audit_logger() -> Mock:
    return Mock()


class TestValidatePathBasic:
    """validate_path 基本路径校验。"""

    def test_read_allowed_path(self, workspace: str, audit_logger: Mock) -> None:
        result = validate_path(
            path=workspace,
            operation="read",
            workspace_root=workspace,
            allowed_dirs=[],
            blocked_paths=[],
            audit_logger=audit_logger,
        )
        assert result.is_safe
        assert result.reason == _VALIDATION_OK

    def test_write_allowed_path(self, workspace: str, audit_logger: Mock) -> None:
        sub = os.path.join(workspace, "subdir")
        os.mkdir(sub)
        result = validate_path(
            path=sub,
            operation="write",
            workspace_root=workspace,
            allowed_dirs=[],
            blocked_paths=[],
            audit_logger=audit_logger,
        )
        assert result.is_safe

    def test_empty_path(self, workspace: str, audit_logger: Mock) -> None:
        result = validate_path(
            path="",
            operation="read",
            workspace_root=workspace,
            allowed_dirs=[],
            blocked_paths=[],
            audit_logger=audit_logger,
        )
        assert not result.is_safe
        assert "empty" in result.reason

    def test_blank_path(self, workspace: str, audit_logger: Mock) -> None:
        result = validate_path(
            path="   ",
            operation="read",
            workspace_root=workspace,
            allowed_dirs=[],
            blocked_paths=[],
            audit_logger=audit_logger,
        )
        assert not result.is_safe
        assert "empty" in result.reason

    def test_null_byte_path(self, workspace: str, audit_logger: Mock) -> None:
        result = validate_path(
            path="file\x00.txt",
            operation="read",
            workspace_root=workspace,
            allowed_dirs=[],
            blocked_paths=[],
            audit_logger=audit_logger,
        )
        assert not result.is_safe
        assert "null byte" in result.reason

    def test_path_too_long(self, workspace: str, audit_logger: Mock) -> None:
        long_path = "a" * 4097
        result = validate_path(
            path=long_path,
            operation="read",
            workspace_root=workspace,
            allowed_dirs=[],
            blocked_paths=[],
            audit_logger=audit_logger,
        )
        assert not result.is_safe
        assert "path too long" in result.reason


class TestValidatePathBlocked:
    """blocked_paths 检查。"""

    def test_blocked_path_rejected(self, workspace: str, audit_logger: Mock) -> None:
        blocked = os.path.join(workspace, "secret")
        os.mkdir(blocked)
        result = validate_path(
            path=blocked,
            operation="read",
            workspace_root=workspace,
            allowed_dirs=[],
            blocked_paths=[blocked],
            audit_logger=audit_logger,
        )
        assert not result.is_safe
        assert "blocked" in result.reason
        audit_logger.log_path_blocked.assert_called_once()

    def test_non_blocked_allowed(self, workspace: str, audit_logger: Mock) -> None:
        result = validate_path(
            path=workspace,
            operation="read",
            workspace_root=workspace,
            allowed_dirs=[],
            blocked_paths=["/nonexistent/blocked"],
            audit_logger=audit_logger,
        )
        assert result.is_safe


class TestValidatePathEscape:
    """路径逃逸检测。"""

    def test_path_escapes_workspace(self, workspace: str, audit_logger: Mock) -> None:
        outside = os.path.join(os.path.dirname(workspace), "escape")
        os.mkdir(outside)
        result = validate_path(
            path=outside,
            operation="read",
            workspace_root=workspace,
            allowed_dirs=[],
            blocked_paths=[],
            audit_logger=audit_logger,
        )
        assert not result.is_safe
        assert "escapes" in result.reason.lower()
        audit_logger.log_path_blocked.assert_called_once()

    def test_allowed_dir_permits_escape(self, workspace: str, audit_logger: Mock) -> None:
        outside = os.path.join(os.path.dirname(workspace), "permitted")
        os.mkdir(outside)
        result = validate_path(
            path=outside,
            operation="read",
            workspace_root=workspace,
            allowed_dirs=[outside],
            blocked_paths=[],
            audit_logger=audit_logger,
        )
        assert result.is_safe

    def test_subpath_within_workspace(self, workspace: str, audit_logger: Mock) -> None:
        sub = os.path.join(workspace, "deep", "nested")
        os.makedirs(sub)
        result = validate_path(
            path=sub,
            operation="read",
            workspace_root=workspace,
            allowed_dirs=[],
            blocked_paths=[],
            audit_logger=audit_logger,
        )
        assert result.is_safe

    def test_relative_path_within_workspace(
        self, workspace: str, audit_logger: Mock
    ) -> None:
        sub = os.path.join(workspace, "subdir")
        os.mkdir(sub)
        cwd = os.getcwd()
        try:
            os.chdir(workspace)
            result = validate_path(
                path="subdir",
                operation="read",
                workspace_root=workspace,
                allowed_dirs=[],
                blocked_paths=[],
                audit_logger=audit_logger,
            )
            assert result.is_safe
        finally:
            os.chdir(cwd)


class TestValidatePathSensitiveWrite:
    """write 操作的敏感路径检查。"""

    def test_write_to_git_dir_rejected(self, workspace: str, audit_logger: Mock) -> None:
        git_dir = os.path.join(workspace, ".git")
        os.mkdir(git_dir)
        result = validate_path(
            path=git_dir,
            operation="write",
            workspace_root=workspace,
            allowed_dirs=[],
            blocked_paths=[],
            audit_logger=audit_logger,
        )
        assert not result.is_safe
        assert "sensitive" in result.reason.lower()

    def test_write_to_pycache_rejected(self, workspace: str, audit_logger: Mock) -> None:
        pycache = os.path.join(workspace, "__pycache__")
        os.mkdir(pycache)
        result = validate_path(
            path=pycache,
            operation="write",
            workspace_root=workspace,
            allowed_dirs=[],
            blocked_paths=[],
            audit_logger=audit_logger,
        )
        assert not result.is_safe

    def test_write_to_sensitive_file_rejected(
        self, workspace: str, audit_logger: Mock
    ) -> None:
        env_path = os.path.join(workspace, ".env")
        Path(env_path).touch()
        result = validate_path(
            path=env_path,
            operation="write",
            workspace_root=workspace,
            allowed_dirs=[],
            blocked_paths=[],
            audit_logger=audit_logger,
        )
        assert not result.is_safe
        assert "sensitive" in result.reason.lower()

    def test_write_to_safe_path_allowed(self, workspace: str, audit_logger: Mock) -> None:
        safe = os.path.join(workspace, "normal_file.txt")
        result = validate_path(
            path=safe,
            operation="write",
            workspace_root=workspace,
            allowed_dirs=[],
            blocked_paths=[],
            audit_logger=audit_logger,
        )
        assert result.is_safe

    def test_read_of_sensitive_path_allowed(
        self, workspace: str, audit_logger: Mock
    ) -> None:
        git_dir = os.path.join(workspace, ".git")
        os.mkdir(git_dir)
        result = validate_path(
            path=git_dir,
            operation="read",
            workspace_root=workspace,
            allowed_dirs=[],
            blocked_paths=[],
            audit_logger=audit_logger,
        )
        assert result.is_safe


class TestValidatePathUrlEncoded:
    """URL 编码路径。"""

    def test_url_encoded_path(self, workspace: str, audit_logger: Mock) -> None:
        sub = os.path.join(workspace, "my file.txt")
        Path(sub).touch()
        url_path = os.path.join(workspace, "my%20file.txt")
        result = validate_path(
            path=url_path,
            operation="read",
            workspace_root=workspace,
            allowed_dirs=[],
            blocked_paths=[],
            audit_logger=audit_logger,
        )
        assert result.is_safe

    def test_double_url_encoded_path(self, workspace: str, audit_logger: Mock) -> None:
        sub = os.path.join(workspace, "my%20file.txt")
        Path(sub).touch()
        double_path = os.path.join(workspace, "my%2520file.txt")
        result = validate_path(
            path=double_path,
            operation="read",
            workspace_root=workspace,
            allowed_dirs=[],
            blocked_paths=[],
            audit_logger=audit_logger,
        )
        assert result.is_safe


class TestValidatePathSecurityError:
    """SecurityError 传播。"""

    def test_oserror_raises_security_error(
        self, workspace: str, audit_logger: Mock, monkeypatch
    ) -> None:
        import codepilot.security._path_validator as pv
        original = pv.resolve_workspace_path

        def mock_resolve(path, workspace_root, **kw):
            raise SecurityError("simulated error")

        monkeypatch.setattr(pv, "resolve_workspace_path", mock_resolve)

        def mock_realpath(*args, **kw):
            raise OSError("path too long")

        monkeypatch.setattr(os.path, "realpath", mock_realpath)
        with pytest.raises(SecurityError):
            validate_path(
                path="/some/path",
                operation="read",
                workspace_root=workspace,
                allowed_dirs=[],
                blocked_paths=[],
                audit_logger=audit_logger,
            )


class TestValidationResult:
    """ValidationResult NamedTuple。"""

    def test_construction(self) -> None:
        result = ValidationResult(True, _VALIDATION_OK)
        assert result.is_safe
        assert result.reason == _VALIDATION_OK

    def test_unpacking(self) -> None:
        result = ValidationResult(False, "blocked")
        safe, reason = result
        assert not safe
        assert reason == "blocked"
