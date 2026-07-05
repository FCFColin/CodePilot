from __future__ import annotations

import os
import subprocess
from pathlib import Path

import structlog

from codepilot.context.providers.base import ContextProvider

logger = structlog.get_logger(__name__)


class GitStatusProvider:
    """提供当前 Git 状态摘要（分支、未提交变更、未追踪文件）。"""

    name = "git_status"
    description = "Current Git status (branch, dirty files)"

    def __init__(self, workspace_root: str = "") -> None:
        self._workspace_root = workspace_root or os.getcwd()
        self._cached: str | None = None
        self._cached_mtime: float = 0.0

    async def get_content(self) -> str:
        git_dir = Path(self._workspace_root) / ".git"
        if not git_dir.exists():
            return ""

        # 检查 .git/index 的修改时间，判断是否需要刷新
        head_path = Path(self._workspace_root) / ".git" / "HEAD"
        mtime = head_path.stat().st_mtime if head_path.exists() else 0.0

        if self._cached is not None and mtime <= self._cached_mtime:
            return self._cached

        self._cached_mtime = mtime
        self._cached = await self._build_status()
        return self._cached

    async def _build_status(self) -> str:
        try:
            branch = self._run_git("rev-parse", "--abbrev-ref", "HEAD")
            short_hash = self._run_git("rev-parse", "--short", "HEAD")
            status = self._run_git("status", "--short")
            lines = [
                "## Git Status",
                f"- Branch: {branch.strip()} ({short_hash.strip()})",
            ]
            if status.strip():
                changed = sum(1 for line in status.strip().split("\n") if line.strip())
                lines.append(f"- Uncommitted changes: {changed} file(s)")
                lines.append(f"```\n{status.strip()}\n```")
            else:
                lines.append("- Working tree clean")
            return "\n".join(lines)
        except Exception as e:
            logger.debug("Git status 获取失败", error=str(e))
            return ""

    def _run_git(self, *args: str) -> str:
        result = subprocess.run(
            ["git", "-C", self._workspace_root, *args],
            capture_output=True, text=True, timeout=10,
        )
        return result.stdout

    async def should_refresh(self) -> bool:
        return True
