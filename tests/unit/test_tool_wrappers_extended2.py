"""tool_wrappers 扩展测试 - 覆盖遗漏的边界与错误路径。"""

from __future__ import annotations

from pathlib import Path
from unittest.mock import AsyncMock, MagicMock

import pytest

from codepilot.tool_wrappers import TrackedToolWrapper
from codepilot.tools.registry import ToolResult


class _MockToolWithPath:
    name = "write_file"
    description = "Write file tool"

    def get_parameters(self):
        return {"type": "object", "properties": {"path": {"type": "string"}}}

    async def execute(self, arguments, sandbox=None, approval=None):
        return ToolResult.ok("success")

    def to_openai_format(self):
        return {"type": "function", "function": {"name": "write_file"}}

    def to_anthropic_format(self):
        return {"name": "write_file"}


class _MockSandbox:
    def __init__(self, is_safe=True, reason=""):
        self._is_safe = is_safe
        self._reason = reason

    def validate_path(self, path, operation="write"):
        from types import SimpleNamespace
        return SimpleNamespace(is_safe=self._is_safe, reason=self._reason)


class _MockGitManager:
    def __init__(self, is_git=True):
        self._is_git = is_git
        self.commit_calls = []

    def is_git_repo(self):
        return self._is_git

    async def auto_commit(self, message, paths):
        self.commit_calls.append((message, paths))
        return "abc1234"


class _MockUndoTrackerExtended:
    def __init__(self):
        self.pushed = []
        self._existing = {}

    def read_file(self, path):
        return self._existing.get(path)

    def push(self, path, content):
        self.pushed.append((path, content))


class TestTrackedToolWrapperExtended:
    """TrackedToolWrapper 遗漏边界测试。"""

    async def test_execute_with_oserror_path(self, tmp_path: Path) -> None:
        tool = _MockToolWithPath()
        undo = _MockUndoTrackerExtended()
        wrapper = TrackedToolWrapper(tool, undo, workspace_root=str(tmp_path))
        # A path that causes os.path.realpath to raise
        result = await wrapper._execute({"path": "\x00invalid"}, sandbox=None)
        assert result.success

    async def test_execute_with_auto_commit_enabled(self, tmp_path: Path) -> None:
        tool = _MockToolWithPath()
        undo = _MockUndoTrackerExtended()
        git_mgr = _MockGitManager(is_git=True)
        wrapper = TrackedToolWrapper(
            tool, undo, workspace_root=str(tmp_path),
            git_manager=git_mgr, auto_commit_enabled=True,
        )
        result = await wrapper._execute({"path": "new_file.py"}, sandbox=None)
        assert result.success
        assert len(git_mgr.commit_calls) == 1

    async def test_execute_with_auto_commit_update(self, tmp_path: Path) -> None:
        tool = _MockToolWithPath()
        undo = _MockUndoTrackerExtended()
        f = tmp_path / "existing_file.py"
        f.write_text("old", encoding="utf-8")
        undo._existing[str(f)] = "old"
        git_mgr = _MockGitManager(is_git=True)
        wrapper = TrackedToolWrapper(
            tool, undo, workspace_root=str(tmp_path),
            git_manager=git_mgr, auto_commit_enabled=True,
        )
        result = await wrapper._execute({"path": str(f)}, sandbox=None)
        assert result.success
        assert len(git_mgr.commit_calls) == 1

    async def test_auto_commit_disabled_skips(self, tmp_path: Path) -> None:
        tool = _MockToolWithPath()
        undo = _MockUndoTrackerExtended()
        git_mgr = _MockGitManager(is_git=True)
        wrapper = TrackedToolWrapper(
            tool, undo, workspace_root=str(tmp_path),
            git_manager=git_mgr, auto_commit_enabled=False,
        )
        await wrapper._execute({"path": "test.py"}, sandbox=None)
        assert len(git_mgr.commit_calls) == 0

    async def test_auto_commit_no_git_repo_skips(self, tmp_path: Path) -> None:
        tool = _MockToolWithPath()
        undo = _MockUndoTrackerExtended()
        git_mgr = _MockGitManager(is_git=False)
        wrapper = TrackedToolWrapper(
            tool, undo, workspace_root=str(tmp_path),
            git_manager=git_mgr, auto_commit_enabled=True,
        )
        await wrapper._execute({"path": "test.py"}, sandbox=None)
        assert len(git_mgr.commit_calls) == 0

    async def test_auto_commit_result_fail_skips(self, tmp_path: Path) -> None:
        class _FailTool(_MockToolWithPath):
            async def execute(self, arguments, sandbox=None, approval=None):
                return ToolResult.fail("failed")
        tool = _FailTool()
        undo = _MockUndoTrackerExtended()
        git_mgr = _MockGitManager(is_git=True)
        wrapper = TrackedToolWrapper(
            tool, undo, workspace_root=str(tmp_path),
            git_manager=git_mgr, auto_commit_enabled=True,
        )
        await wrapper._execute({"path": "test.py"}, sandbox=None)
        assert len(git_mgr.commit_calls) == 0

    async def test_no_path_skips_undo(self, tmp_path: Path) -> None:
        tool = _MockToolWithPath()
        undo = _MockUndoTrackerExtended()
        wrapper = TrackedToolWrapper(tool, undo, workspace_root=str(tmp_path))
        await wrapper._execute({}, sandbox=None)
        assert len(undo.pushed) == 0

    async def test_sandbox_validates_path_before_undo(self, tmp_path: Path) -> None:
        tool = _MockToolWithPath()
        undo = _MockUndoTrackerExtended()
        wrapper = TrackedToolWrapper(tool, undo, workspace_root=str(tmp_path))
        sandbox = _MockSandbox(is_safe=False, reason="blocked")
        result = await wrapper._execute({"path": "test.txt"}, sandbox=sandbox)
        assert not result.success
        assert len(undo.pushed) == 0