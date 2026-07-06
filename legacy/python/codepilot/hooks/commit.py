"""自动 Git 提交 Hook。

在 TOOL_CALL_AFTER 事件中对 write_file/edit_file 操作调用
GitManager.auto_commit。所有异常静默处理。
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import structlog

from codepilot.git.manager import GitManager
from codepilot.hooks.registry import BaseHook, HookEvent, HookResult

logger = structlog.get_logger(__name__)

# 触发提交的工具名
_COMMIT_TOOL_NAMES: frozenset[str] = frozenset({"write_file", "edit_file"})


class GitCommitHook(BaseHook):
    """自动 Git 提交 Hook。"""

    def __init__(self, git_manager: GitManager) -> None:
        """初始化 GitCommitHook。"""
        self._git_manager = git_manager

    def name(self) -> str:
        return "auto_git_commit"

    async def on_event(self, event: HookEvent, context: dict[str, Any]) -> HookResult:  # noqa: PLR0915
        """处理事件，对文件操作工具调用 auto_commit。"""
        if event != HookEvent.TOOL_CALL_AFTER:
            return HookResult(
                success=True,
                output="",
                should_retry=False,
                retry_message=None,
            )

        tool_name = context.get("tool_name", "")
        path = context.get("path")
        result = context.get("result", "")

        if tool_name not in _COMMIT_TOOL_NAMES:
            return HookResult(
                success=True,
                output="",
                should_retry=False,
                retry_message=None,
            )

        if path is None:
            return HookResult(
                success=True,
                output="",
                should_retry=False,
                retry_message=None,
            )

        if isinstance(result, str) and result.startswith("Error"):
            return HookResult(
                success=True,
                output="",
                should_retry=False,
                retry_message=None,
            )

        try:
            commit_hash = await self._git_manager.auto_commit(
                f"auto commit by hook: {tool_name} {path}",
                [Path(path)],
            )
            if commit_hash is not None:
                return HookResult(
                    success=True,
                    output=commit_hash,
                    should_retry=False,
                    retry_message=None,
                )
            return HookResult(
                success=False,
                output="",
                should_retry=False,
                retry_message=None,
            )
        except Exception as e:
            logger.warning(
                "GitCommitHook 异常",
                path=path,
                error=str(e),
                tool_name=tool_name,
            )
            return HookResult(
                success=False,
                output="",
                should_retry=False,
                retry_message=None,
            )


__all__ = ["GitCommitHook"]
