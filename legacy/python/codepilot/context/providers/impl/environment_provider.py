from __future__ import annotations

import os
import platform
import sys

from codepilot.context.providers.base import ContextProvider


class EnvironmentProvider:
    """提供运行环境信息（操作系统、Python 版本、工作目录等）。"""

    name = "environment"
    description = "Runtime environment information"

    def __init__(self, workspace_root: str = "") -> None:
        self._workspace_root = workspace_root or os.getcwd()
        self._cached: str | None = None

    async def get_content(self) -> str:
        if self._cached is not None:
            return self._cached
        lines = [
            "## Environment",
            f"- OS: {platform.system()} {platform.release()}",
            f"- Python: {sys.version.split()[0]}",
            f"- Working directory: {self._workspace_root}",
        ]
        # 检测是否在 git 仓库中
        git_dir = os.path.join(self._workspace_root, ".git")
        if os.path.isdir(git_dir) or os.path.isfile(git_dir):
            lines.append(f"- Git repository: yes")
        else:
            lines.append("- Git repository: no")
        self._cached = "\n".join(lines)
        return self._cached

    async def should_refresh(self) -> bool:
        return False  # 环境信息不会变化，无需刷新
