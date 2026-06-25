"""tests/unit 级别的共享 fixtures 和 hooks。"""

from __future__ import annotations

import os

import pytest


def pytest_collection_modifyitems(
    config: pytest.Config, items: list[pytest.Item]
) -> None:
    """在 Windows 上跳过符号链接逃逸测试。

    Windows 的 os.path.realpath 在某些配置下不解析符号链接，
    导致 sandbox 的符号链接逃逸检测测试不稳定。
    """
    if os.name != "nt":
        return
    skip_symlink = pytest.mark.skip(reason="Windows realpath 可能不解析符号链接")
    for item in items:
        if "symlink_escape" in item.nodeid:
            item.add_marker(skip_symlink)
