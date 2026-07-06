"""Git 仓库管理器。

通过 asyncio.create_subprocess_exec 调用真实 git 命令实现仓库检测、
自动提交、撤销、脏文件检测。
所有操作在非 git 仓库中静默失败返回 None/False/[]，禁止抛异常。
禁止使用 GitPython 库。
"""

from __future__ import annotations

import asyncio
import subprocess
from dataclasses import dataclass
from pathlib import Path

import structlog

logger = structlog.get_logger(__name__)

# codepilot 提交信息前缀
_CODEPILOT_PREFIX = "[codepilot]"

# 默认子进程超时（秒）
_DEFAULT_TIMEOUT = 30

# worktree 默认存储目录名（相对于 repo 根目录）
_WORKTREE_DIR = ".worktrees"


@dataclass
class WorktreeInfo:
    """Git worktree 信息。"""

    path: Path
    branch: str
    head: str
    is_main: bool = False

    def to_dict(self) -> dict[str, str]:
        return {
            "path": str(self.path),
            "branch": self.branch,
            "head": self.head[:8],
            "is_main": str(self.is_main),
        }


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

    # ========================================================================
    # Worktree 隔离操作
    # ========================================================================

    async def create_worktree(
        self,
        name: str,
        branch: str | None = None,
        base: str | None = None,
    ) -> WorktreeInfo | None:
        """创建新的 git worktree。

        在 repo 根目录下的 .worktrees/ 子目录中创建隔离工作区。
        每个 worktree 可以有独立的分支和 session。

        Args:
            name: worktree 名称（用作目录名）。
            branch: 新分支名，None 时自动生成 "codepilot/<name>"。
            base: 基于的提交/分支，None 时使用当前 HEAD。

        Returns:
            WorktreeInfo，失败返回 None。
        """
        if self.repo is None:
            logger.warning("非 git 仓库，无法创建 worktree")
            return None

        branch_name = branch or f"codepilot/{name}"
        base_ref = base or "HEAD"
        worktree_path = self.repo / _WORKTREE_DIR / name

        # 确保父目录存在
        worktree_path.parent.mkdir(parents=True, exist_ok=True)

        # 创建 worktree（使用 -b 创建新分支）
        result = await self._run_git(
            "worktree", "add", "-b", branch_name,
            str(worktree_path), base_ref,
            cwd=self.repo,
        )
        if result is None:
            logger.warning(
                "创建 worktree 失败",
                name=name, branch=branch_name, base=base_ref,
            )
            return None

        # 获取 HEAD
        head = await self._run_git(
            "rev-parse", "HEAD", cwd=worktree_path
        )
        if head is None:
            head = ""

        logger.info(
            "worktree 已创建",
            name=name, path=str(worktree_path), branch=branch_name,
        )
        return WorktreeInfo(
            path=worktree_path,
            branch=branch_name,
            head=head,
            is_main=False,
        )

    async def list_worktrees(self) -> list[WorktreeInfo]:
        """列出所有 git worktree。

        Returns:
            WorktreeInfo 列表，非 git 仓库返回空列表。
        """
        if self.repo is None:
            return []

        output = await self._run_git(
            "worktree", "list", "--porcelain",
            cwd=self.repo,
        )
        if output is None:
            return []

        worktrees: list[WorktreeInfo] = []
        current: dict[str, str] = {}

        for line in output.splitlines():
            if not line:
                if current:
                    worktrees.append(self._parse_worktree_entry(current))
                    current = {}
                continue
            if line.startswith("worktree "):
                current["path"] = line[len("worktree "):]
            elif line.startswith("HEAD "):
                current["head"] = line[len("HEAD "):]
            elif line.startswith("branch "):
                current["branch"] = line[len("branch "):]
            elif line == "detached":
                current["branch"] = "(detached)"

        if current:
            worktrees.append(self._parse_worktree_entry(current))

        return worktrees

    @staticmethod
    def _parse_worktree_entry(entry: dict[str, str]) -> WorktreeInfo:
        """解析 worktree 条目。"""
        path = Path(entry.get("path", ""))
        branch = entry.get("branch", "")
        head = entry.get("head", "")
        # 第一个 worktree 是主工作区
        is_main = "codepilot" not in str(path) and ".worktrees" not in str(path)
        return WorktreeInfo(
            path=path,
            branch=branch,
            head=head,
            is_main=is_main,
        )

    async def delete_worktree(self, path: str | Path) -> bool:
        """删除 git worktree。

        Args:
            path: worktree 路径。

        Returns:
            是否删除成功。
        """
        if self.repo is None:
            return False

        worktree_path = Path(path)
        result = await self._run_git(
            "worktree", "remove", str(worktree_path),
            cwd=self.repo,
        )
        if result is None:
            # 尝试强制删除
            result = await self._run_git(
                "worktree", "remove", "--force", str(worktree_path),
                cwd=self.repo,
            )
            if result is None:
                logger.warning("删除 worktree 失败", path=str(worktree_path))
                return False

        logger.info("worktree 已删除", path=str(worktree_path))
        return True

    def switch_worktree(self, path: str | Path) -> bool:
        """切换到指定 worktree（更新 workspace_root）。

        注意：此方法只更新 GitManager 的 workspace_root 指向，
       不改变进程的当前工作目录。调用方需自行处理工作目录切换。

        Args:
            path: worktree 路径。

        Returns:
            是否切换成功。
        """
        worktree_path = Path(path)
        if not worktree_path.exists():
            logger.warning("worktree 路径不存在", path=str(worktree_path))
            return False

        self.workspace_root = worktree_path
        logger.info("已切换到 worktree", path=str(worktree_path))
        return True


__all__ = ["GitManager", "WorktreeInfo"]
