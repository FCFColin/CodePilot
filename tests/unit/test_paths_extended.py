"""security/paths.py 补充测试——allowed_dirs 边界与路径遍历。"""

from __future__ import annotations

import os

import pytest

from codepilot_foundation.exceptions import SecurityError
from codepilot.security.paths import resolve_workspace_path


class TestAllowedDirs:
    """覆盖 allowed_dirs 分支（lines 56-63）。"""

    def test_allowed_dir_exact_match(self, tmp_path: object) -> None:
        tmp = str(tmp_path)  # type: ignore[attr-defined]
        subdir = os.path.join(tmp, "sub")
        os.makedirs(subdir)
        result = resolve_workspace_path(
            os.path.join(subdir, "file.txt"),
            "/nonexistent/workspace",
            allowed_dirs=[subdir],
        )
        assert result == os.path.realpath(os.path.join(subdir, "file.txt"))

    def test_allowed_dir_prefix_match(self, tmp_path: object) -> None:
        tmp = str(tmp_path)  # type: ignore[attr-defined]
        subdir = os.path.join(tmp, "allowed")
        os.makedirs(subdir)
        result = resolve_workspace_path(
            os.path.join(subdir, "nested", "file.txt"),
            "/nonexistent/workspace",
            allowed_dirs=[subdir],
        )
        assert result == os.path.realpath(os.path.join(subdir, "nested", "file.txt"))

    def test_not_in_allowed_dirs_raises(self, tmp_path: object) -> None:
        tmp = str(tmp_path)  # type: ignore[attr-defined]
        subdir = os.path.join(tmp, "allowed")
        os.makedirs(subdir)
        with pytest.raises(SecurityError, match="escapes"):
            resolve_workspace_path(
                os.path.join(tmp, "forbidden", "file.txt"),
                "/nonexistent/workspace",
                allowed_dirs=[subdir],
            )


class TestPathTraversal:
    """路径遍历攻击测试。"""

    def test_dotdot_escape_raises(self, tmp_path: object) -> None:
        tmp = str(tmp_path)  # type: ignore[attr-defined]
        with pytest.raises(SecurityError, match="escapes"):
            resolve_workspace_path("../../../etc/passwd", tmp)

    def test_absolute_path_outside_workspace_raises(self, tmp_path: object) -> None:
        tmp = str(tmp_path)  # type: ignore[attr-defined]
        with pytest.raises(SecurityError):
            resolve_workspace_path("/etc/passwd", tmp)

    def test_workspace_root_itself_ok(self, tmp_path: object) -> None:
        tmp = str(tmp_path)  # type: ignore[attr-defined]
        result = resolve_workspace_path(".", tmp)
        assert result == os.path.realpath(tmp)

    def test_normal_relative_path_ok(self, tmp_path: object) -> None:
        tmp = str(tmp_path)  # type: ignore[attr-defined]
        result = resolve_workspace_path("src/app.py", tmp)
        assert result == os.path.realpath(os.path.join(tmp, "src", "app.py"))


class TestEdgeCases:
    def test_empty_allowed_dirs_list(self, tmp_path: object) -> None:
        tmp = str(tmp_path)  # type: ignore[attr-defined]
        # allowed_dirs=[] 为 falsy，不进入 allowed_dirs 分支
        with pytest.raises(SecurityError):
            resolve_workspace_path("/etc/passwd", tmp, allowed_dirs=[])

    def test_allowed_dirs_none(self, tmp_path: object) -> None:
        tmp = str(tmp_path)  # type: ignore[attr-defined]
        result = resolve_workspace_path("file.txt", tmp, allowed_dirs=None)
        assert result == os.path.realpath(os.path.join(tmp, "file.txt"))
