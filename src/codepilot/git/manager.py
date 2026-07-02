"""Git 仓库管理器。

通过 asyncio.create_subprocess_exec 调用真实 git 命令实现仓库检测、
自动提交、撤销、脏文件检测。
所有操作在非 git 仓库中静默失败返回 None/False/[]，禁止抛异常。
禁止使用 GitPython 库。
"""

from __future__ import annotations

import asyncio
import subprocess
from pathlib import Path

import structlog

logger = structlog.get_logger(__name__)

# codepilot 提交信息前缀
_CODEPILOT_PREFIX = "[codepilot]"

# 默认子进程超时（秒）
_DEFAULT_TIMEOUT = 30


class GitManager:
    """Git 仓库管理器，封装常用 git 操作。

    所有 git 操作通过 asyncio.create_subprocess_exec 调用真实 git 命令。
    在非 git 仓库中所有操作静默失败，返回 None/False/[]，不抛异常。

    Attributes:
        workspace_root: 工作区根目录。
        repo: 检测到的 git 仓库根目录 Path，非 git 仓库时为 None。
    """

    def __init__(self, workspace_root: Path, repo: Path | None = None) -> None:
        """初始化 GitManager。

        Args:
            workspace_root: 工作区根目录路径。
            repo: 可选的 git 仓库根目录，由 create() 自动检测。
        """
        self.workspace_root: Path = workspace_root
        self.repo: Path | None = repo
        if self.repo is not None:
            logger.debug("检测到 git 仓库", repo=str(self.repo))

    @classmethod
    async def create(cls, workspace_root: Path) -> GitManager:
        """异步工厂方法，创建 GitManager 并检测是否在 git 仓库中。"""
        repo = await cls._detect_repo(workspace_root)
        return cls(workspace_root, repo)

    @staticmethod
    async def _detect_repo(workspace_root: Path) -> Path | None:
        """检测 workspace_root 是否在 git 仓库中。"""
        stdout = await GitManager._run_git(
            "rev-parse", "--show-toplevel", cwd=workspace_root
        )
        if stdout is None:
            return None
        toplevel = stdout.strip()
        return Path(toplevel) if toplevel else None

    @staticmethod
    async def _run_git(*args: str, cwd: Path | None = None) -> str | None:
        """执行 git 命令，返回 stdout（去除换行），失败返回 None。"""
        try:
            proc = await asyncio.wait_for(
                asyncio.create_subprocess_exec(
                    "git",
                    *args,
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE,
                    cwd=cwd,
                ),
                timeout=_DEFAULT_TIMEOUT,
            )
            stdout, _ = await proc.communicate()
            if proc.returncode != 0:
                return None
            return stdout.decode().strip()
        except (TimeoutError, OSError, subprocess.SubprocessError) as e:
            logger.debug("git 命令失败: %s %s", args[0] if args else "", str(e))
            return None

    def is_git_repo(self) -> bool:
        """返回当前工作区是否在 git 仓库中。"""
        return self.repo is not None

    async def auto_commit(self, message: str, paths: list[Path]) -> str | None:
        """自动提交指定路径的修改。"""
        if self.repo is None or not paths:
            return None

        commit_message = (
            f"{_CODEPILOT_PREFIX} {message}"
            if not message.startswith(_CODEPILOT_PREFIX)
            else message
        )
        str_paths = [str(p) for p in paths]

        try:
            add_ok = await self._run_git("add", *str_paths, cwd=self.workspace_root)
            if add_ok is None:
                logger.warning("git add 失败", paths=str_paths)
                return None

            commit_ok = await self._run_git(
                "commit",
                "--only",
                "-m",
                commit_message,
                "--",
                *str_paths,
                cwd=self.workspace_root,
            )
            if commit_ok is None:
                logger.debug("git commit 失败（可能无变更）")
                return None

            commit_hash = await self._run_git(
                "rev-parse", "HEAD", cwd=self.workspace_root
            )
            if commit_hash is None:
                logger.warning("获取 HEAD hash 失败")
                return None

            short_hash = commit_hash[:8]
            logger.info("auto_commit 成功", hash=short_hash, message=commit_message)
            return short_hash
        except (TimeoutError, OSError, subprocess.SubprocessError) as e:
            logger.warning("auto_commit 异常", error=str(e))
            return None

    async def undo_last_commit(self) -> tuple[bool, str]:
        """撤销最近一次提交（仅当它是 codepilot 提交时）。"""
        if self.repo is None:
            return False, "非 git 仓库，无法撤销提交"

        log_line = await self._run_git(
            "log", "--oneline", "-1", cwd=self.workspace_root
        )
        if log_line is None:
            return False, "无法读取 git log（可能无提交）"

        parts = log_line.split(" ", 1)
        if len(parts) < 2:
            return False, "无法解析提交信息"
        commit_message = parts[1]

        if not commit_message.startswith(_CODEPILOT_PREFIX):
            return False, "最近一次提交不是 codepilot 提交，拒绝回滚"

        has_parent = await self._run_git(
            "rev-parse", "--verify", "HEAD~1", cwd=self.workspace_root
        )
        if has_parent is not None:
            reset_ok = await self._run_git(
                "reset", "--soft", "HEAD~1", cwd=self.workspace_root
            )
        else:
            reset_ok = await self._run_git(
                "update-ref", "-d", "HEAD", cwd=self.workspace_root
            )

        if reset_ok is None:
            return False, "git reset 失败"
        logger.info("已撤销 codepilot 提交", message=commit_message)
        return True, commit_message

    async def get_dirty_files(self) -> list[Path]:
        """获取已修改但未提交的文件列表。"""
        if self.repo is None:
            return []

        output = await self._run_git("status", "--porcelain", cwd=self.workspace_root)
        if output is None:
            return []

        dirty_files: list[Path] = []
        for line in output.splitlines():
            if not line:
                continue
            file_part = line[3:]
            if " -> " in file_part:
                file_part = file_part.split(" -> ", 1)[1]
            file_part = file_part.strip().strip('"')
            if file_part:
                dirty_files.append(Path(file_part))
        return dirty_files


__all__ = ["GitManager"]
