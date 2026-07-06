"""Checkpoint 系统 — 基于 Git stash/commit 的检查点管理。

每轮 Agent 执行前创建 Git stash/commit 检查点，支持恢复到任意历史点。
复用现有 GitManager，简单且足够。

参考：cline 的 CheckpointEntry + compareCheckpointToWorkspace + findCheckpointForRun。
不采用 opencode 的内容寻址树（过于复杂）。
"""

from __future__ import annotations

import time
from dataclasses import dataclass, field
from enum import Enum
from typing import Any

import structlog

from codepilot.git.manager import GitManager

logger = structlog.get_logger(__name__)


class CheckpointKind(str, Enum):
    """检查点类型。"""

    STASH = "stash"  # Git stash 检查点
    COMMIT = "commit"  # Git commit 检查点
    INITIAL = "initial"  # 初始状态（无变更）


@dataclass
class CheckpointEntry:
    """检查点条目。

    参考 cline 的 CheckpointEntry：ref/createdAt/runCount/kind。
    """

    ref: str  # Git 引用（stash@{n} 或 commit hash）
    created_at: float  # 创建时间（monotonic）
    run_count: int  # 创建时的 Agent 运行轮次
    kind: CheckpointKind  # 检查点类型
    message: str = ""  # 描述信息


class CheckpointManager:
    """检查点管理器。

    基于 Git stash/commit 实现检查点：
    - 每轮 Agent 执行前创建检查点（Git stash 或 commit）
    - 支持列出、对比和恢复检查点
    - 检查点历史存储在内存中（随会话生命周期）

    使用方式：
    ```python
    manager = CheckpointManager(git_manager)
    # 创建检查点
    entry = await manager.create_checkpoint(run_count=1)
    # 列出检查点
    entries = manager.list_checkpoints()
    # 对比检查点与当前工作区
    diff = await manager.diff_checkpoint(entry)
    # 恢复到检查点
    await manager.restore_checkpoint(entry)
    ```
    """

    def __init__(self, git_manager: GitManager) -> None:
        self._git = git_manager
        self._checkpoints: list[CheckpointEntry] = []
        self._run_count = 0

    @property
    def run_count(self) -> int:
        """当前运行轮次。"""
        return self._run_count

    @property
    def checkpoints(self) -> list[CheckpointEntry]:
        """所有检查点列表。"""
        return list(self._checkpoints)

    async def create_checkpoint(
        self,
        run_count: int | None = None,
        message: str = "",
    ) -> CheckpointEntry | None:
        """创建检查点。

        在 Agent 执行前调用，保存当前工作区状态。
        如果工作区无变更，记录为 INITIAL 类型。
        如果有变更，使用 Git stash 创建检查点。

        Args:
            run_count: 运行轮次。None 时自动递增。
            message: 检查点描述信息。

        Returns:
            CheckpointEntry 或 None（非 Git 仓库时）。
        """
        if not self._git.is_git_repo():
            logger.debug("非 Git 仓库，跳过检查点创建")
            return None

        if run_count is not None:
            self._run_count = run_count
        else:
            self._run_count += 1

        # 检查工作区是否有变更
        dirty_files = await self._git.get_dirty_files()
        if not dirty_files:
            # 无变更，记录为 INITIAL
            entry = CheckpointEntry(
                ref="HEAD",
                created_at=time.monotonic(),
                run_count=self._run_count,
                kind=CheckpointKind.INITIAL,
                message=message or f"Checkpoint {self._run_count} (no changes)",
            )
            self._checkpoints.append(entry)
            logger.debug("检查点创建（无变更）", run_count=self._run_count)
            return entry

        # 有变更，创建 Git stash
        stash_ok = await GitManager._run_git(
            "stash", "create", cwd=self._git.workspace_root
        )
        if stash_ok is None:
            # stash create 失败，可能是已暂存或其他原因
            # 尝试直接使用当前 HEAD
            head = await GitManager._run_git(
                "rev-parse", "HEAD", cwd=self._git.workspace_root
            )
            entry = CheckpointEntry(
                ref=head or "HEAD",
                created_at=time.monotonic(),
                run_count=self._run_count,
                kind=CheckpointKind.COMMIT,
                message=message or f"Checkpoint {self._run_count}",
            )
        else:
            entry = CheckpointEntry(
                ref=stash_ok,
                created_at=time.monotonic(),
                run_count=self._run_count,
                kind=CheckpointKind.STASH,
                message=message or f"Checkpoint {self._run_count}",
            )

        self._checkpoints.append(entry)
        logger.info(
            "检查点已创建",
            run_count=self._run_count,
            kind=entry.kind.value,
            ref=entry.ref[:12],
            dirty_files=len(dirty_files),
        )
        return entry

    def list_checkpoints(self) -> list[CheckpointEntry]:
        """列出所有检查点。"""
        return list(self._checkpoints)

    def find_checkpoint_for_run(self, run_count: int) -> CheckpointEntry | None:
        """按运行轮次查找检查点。

        查找 run_count 最接近且不超过指定值的检查点。

        Args:
            run_count: 运行轮次。

        Returns:
            匹配的 CheckpointEntry 或 None。
        """
        candidates = [
            cp for cp in self._checkpoints if cp.run_count <= run_count
        ]
        if not candidates:
            return None
        return max(candidates, key=lambda cp: cp.run_count)

    async def diff_checkpoint(
        self,
        checkpoint: CheckpointEntry,
    ) -> str:
        """对比检查点与当前工作区的差异。

        Args:
            checkpoint: 要对比的检查点。

        Returns:
            unified-diff 格式的差异文本。
        """
        if not self._git.is_git_repo():
            return "非 Git 仓库，无法对比"

        if checkpoint.kind == CheckpointKind.INITIAL:
            # INITIAL 类型对比 HEAD 与工作区
            diff = await GitManager._run_git(
                "diff", "HEAD", cwd=self._git.workspace_root
            )
        else:
            # STASH/COMMIT 类型对比检查点与工作区
            diff = await GitManager._run_git(
                "diff", checkpoint.ref, cwd=self._git.workspace_root
            )

        return diff or "（无差异）"

    async def restore_checkpoint(
        self,
        checkpoint: CheckpointEntry,
    ) -> bool:
        """恢复到指定检查点。

        Args:
            checkpoint: 要恢复到的检查点。

        Returns:
            True 恢复成功，False 失败。
        """
        if not self._git.is_git_repo():
            logger.warning("非 Git 仓库，无法恢复检查点")
            return False

        try:
            if checkpoint.kind == CheckpointKind.INITIAL:
                # INITIAL 类型：恢复到 HEAD
                await GitManager._run_git(
                    "checkout", "--", ".", cwd=self._git.workspace_root
                )
            elif checkpoint.kind == CheckpointKind.STASH:
                # STASH 类型：应用 stash
                await GitManager._run_git(
                    "checkout", ".", cwd=self._git.workspace_root
                )
                await GitManager._run_git(
                    "stash", "apply", checkpoint.ref,
                    cwd=self._git.workspace_root,
                )
            elif checkpoint.kind == CheckpointKind.COMMIT:
                # COMMIT 类型：checkout 到该 commit
                await GitManager._run_git(
                    "checkout", checkpoint.ref, "--", ".",
                    cwd=self._git.workspace_root,
                )

            logger.info(
                "检查点已恢复",
                run_count=checkpoint.run_count,
                kind=checkpoint.kind.value,
                ref=checkpoint.ref[:12],
            )
            return True
        except Exception as e:
            logger.error("检查点恢复失败", error=str(e))
            return False

    def clear(self) -> None:
        """清除所有检查点记录。"""
        self._checkpoints.clear()
        self._run_count = 0


__all__ = ["CheckpointEntry", "CheckpointKind", "CheckpointManager"]
