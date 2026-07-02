"""GitCommitHook 单元测试。

覆盖：on_event 的不同事件类型、不同工具名、无路径、错误结果、git 成功/失败。
"""

from __future__ import annotations

from unittest.mock import AsyncMock

import pytest

from codepilot.hooks.commit import GitCommitHook
from codepilot.hooks.registry import HookEvent, HookResult


@pytest.fixture
def git_manager() -> AsyncMock:
    gm = AsyncMock()
    gm.auto_commit.return_value = "abc123"
    return gm


class TestGitCommitHook:
    """GitCommitHook 核心逻辑。"""

    async def test_wrong_event_returns_success(self, git_manager: AsyncMock) -> None:
        hook = GitCommitHook(git_manager)
        result = await hook.on_event(HookEvent.TURN_END, {})
        assert result["success"]
        assert result["output"] == ""

    async def test_non_commit_tool_skips(self, git_manager: AsyncMock) -> None:
        hook = GitCommitHook(git_manager)
        result = await hook.on_event(
            HookEvent.TOOL_CALL_AFTER,
            {"tool_name": "read_file", "path": "/f.txt", "result": "ok"},
        )
        assert result["success"]
        git_manager.auto_commit.assert_not_called()

    async def test_no_path_skips(self, git_manager: AsyncMock) -> None:
        hook = GitCommitHook(git_manager)
        result = await hook.on_event(
            HookEvent.TOOL_CALL_AFTER,
            {"tool_name": "write_file", "path": None, "result": "ok"},
        )
        assert result["success"]
        git_manager.auto_commit.assert_not_called()

    async def test_error_result_skips(self, git_manager: AsyncMock) -> None:
        hook = GitCommitHook(git_manager)
        result = await hook.on_event(
            HookEvent.TOOL_CALL_AFTER,
            {"tool_name": "write_file", "path": "/f.txt", "result": "Error: failed"},
        )
        assert result["success"]
        git_manager.auto_commit.assert_not_called()

    async def test_successful_commit(self, git_manager: AsyncMock) -> None:
        hook = GitCommitHook(git_manager)
        result = await hook.on_event(
            HookEvent.TOOL_CALL_AFTER,
            {"tool_name": "write_file", "path": "/f.txt", "result": "ok"},
        )
        assert result["success"]
        assert result["output"] == "abc123"
        git_manager.auto_commit.assert_called_once()

    async def test_git_returns_none(self, git_manager: AsyncMock) -> None:
        git_manager.auto_commit.return_value = None
        hook = GitCommitHook(git_manager)
        result = await hook.on_event(
            HookEvent.TOOL_CALL_AFTER,
            {"tool_name": "edit_file", "path": "/f.txt", "result": "ok"},
        )
        assert not result["success"]

    async def test_git_exception_caught(self, git_manager: AsyncMock) -> None:
        git_manager.auto_commit.side_effect = RuntimeError("git error")
        hook = GitCommitHook(git_manager)
        result = await hook.on_event(
            HookEvent.TOOL_CALL_AFTER,
            {"tool_name": "write_file", "path": "/f.txt", "result": "ok"},
        )
        assert not result["success"]

    def test_name(self) -> None:
        hook = GitCommitHook(AsyncMock())
        assert hook.name() == "auto_git_commit"