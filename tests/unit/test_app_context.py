"""上下文管理相关单元测试。

覆盖：UndoTracker 撤销逻辑、TrackedToolWrapper 工具包装器、MCPToolWrapper、
工具注册完整性、create_app 工厂、HookRegistry、RepoMapper 创建、
Git 集成、App 组件初始化。
使用 mock 隔离 provider 网络调用，tmp_path 隔离文件系统。
"""

from __future__ import annotations

import builtins
import os
import subprocess
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from conftest import _make_config

from codepilot.app import (
    App,
    MCPToolWrapper,
    TrackedToolWrapper,
    UndoTracker,
    create_app,
)
from codepilot.config import Config
from codepilot.tools.registry import BaseTool, ToolResult


# ============================================================================
# 辅助函数与 Mock 工具
# ============================================================================


@pytest.fixture(autouse=True)
def _autouse_clear_codepilot_env(monkeypatch: pytest.MonkeyPatch) -> None:
    """自动清除所有 CODEPILOT_ 前缀的环境变量，避免测试间污染。"""
    for key in list(os.environ.keys()):
        if key.startswith("CODEPILOT_"):
            monkeypatch.delenv(key, raising=False)


class _MockTool(BaseTool):
    """测试用 mock 工具，可配置返回结果。"""

    name = "mock_tool"
    description = "Mock tool for testing"

    def __init__(self, result: ToolResult | None = None) -> None:
        self.execute_called: bool = False
        self.execute_args: dict[str, Any] | None = None
        self._result: ToolResult = result or ToolResult.ok("mock result")

    def get_parameters(self) -> dict[str, Any]:
        return {"type": "object", "properties": {}}

    async def _execute(
        self,
        arguments: dict[str, Any],
        sandbox: Any = None,
        approval: Any = None,
    ) -> ToolResult:
        self.execute_called = True
        self.execute_args = arguments
        return self._result

    async def execute(
        self,
        arguments: dict[str, Any],
        sandbox: Any = None,
        approval: Any = None,
    ) -> ToolResult:
        return await self._execute(arguments, sandbox, approval)


class _FailingTool(BaseTool):
    """总是失败的 mock 工具。"""

    name = "failing_tool"
    description = "Tool that always fails"

    def get_parameters(self) -> dict[str, Any]:
        return {"type": "object", "properties": {}}

    async def _execute(
        self,
        arguments: dict[str, Any],
        sandbox: Any = None,
        approval: Any = None,
    ) -> ToolResult:
        return ToolResult.fail("tool execution failed")

    async def execute(
        self,
        arguments: dict[str, Any],
        sandbox: Any = None,
        approval: Any = None,
    ) -> ToolResult:
        return await self._execute(arguments, sandbox, approval)


def _make_mock_git_manager(
    is_repo: bool = True, auto_commit_result: str | None = "abc12345"
) -> MagicMock:
    """创建 mock GitManager。"""
    mgr = MagicMock()
    mgr.is_git_repo.return_value = is_repo
    mgr.auto_commit = AsyncMock(return_value=auto_commit_result)
    return mgr


# ============================================================================
# TestAppComponents
# ============================================================================


class TestAppComponents:
    """App 组件组装测试。"""

    def test_app_components_initialized(self, tmp_path: Path) -> None:
        """App 初始化所有组件。"""
        config = _make_config(tmp_path)
        app = App(config)
        assert app.config is config
        assert app.provider is not None
        assert app.token_counter is not None
        assert app.sandbox is not None
        assert app.approval is not None
        assert app.compressor is not None
        assert app.context_manager is not None
        assert app.undo_tracker is not None
        assert app.tool_registry is not None
        assert app.display is not None
        assert app.agent_loop is not None

    def test_app_repo_mapper_initialized(self, tmp_path: Path) -> None:
        """App 初始化 repo_mapper 属性并注入 AgentLoop。"""
        config = _make_config(tmp_path)
        app = App(config)
        # repo_mapper 属性存在（tree-sitter 可用时为 RepoMapper，否则 None）
        assert hasattr(app, "repo_mapper")
        # AgentLoop 持有相同的 repo_mapper 引用
        assert app.agent_loop.repo_mapper is app.repo_mapper

    def test_app_repo_mapper_disabled_returns_none(self, tmp_path: Path) -> None:
        """repomap.enabled 为 False 时 repo_mapper 为 None。"""
        config = _make_config(tmp_path)
        config.repomap.enabled = False
        app = App(config)
        assert app.repo_mapper is None
        assert app.agent_loop.repo_mapper is None

    def test_tool_registry_wraps_write_and_edit(self, tmp_path: Path) -> None:
        """工具注册表中 write_file 和 edit_file 被 TrackedToolWrapper 包装。"""
        config = _make_config(tmp_path)
        app = App(config)
        write_tool = app.tool_registry.get("write_file")
        edit_tool = app.tool_registry.get("edit_file")
        assert write_tool is not None
        assert edit_tool is not None
        assert isinstance(write_tool, TrackedToolWrapper)
        assert isinstance(edit_tool, TrackedToolWrapper)


# ============================================================================
# TestUndoTracker
# ============================================================================


class TestUndoTracker:
    """UndoTracker 撤销逻辑测试。"""

    def test_undo_empty_stack(self) -> None:
        """空栈时 undo 返回 (False, 提示信息)。"""
        tracker = UndoTracker()
        success, message = tracker.undo()
        assert success is False
        assert "没有可撤销" in message

    def test_undo_new_file(self, tmp_path: Path) -> None:
        """撤销新建文件（old_content 为 None）时删除文件。"""
        tracker = UndoTracker()
        file_path = tmp_path / "new_file.txt"
        file_path.write_text("content", encoding="utf-8")
        tracker._stack.append((str(file_path), None))
        success, message = tracker.undo()
        assert success is True
        assert "已删除" in message
        assert not file_path.exists()

    def test_undo_restore_content(self, tmp_path: Path) -> None:
        """撤销文件修改时恢复原内容。"""
        tracker = UndoTracker()
        file_path = tmp_path / "file.txt"
        file_path.write_text("modified", encoding="utf-8")
        tracker._stack.append((str(file_path), "original"))
        success, message = tracker.undo()
        assert success is True
        assert "已恢复" in message
        assert file_path.read_text(encoding="utf-8") == "original"

    def test_undo_os_error(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """撤销时遇到 OSError 返回失败。"""
        tracker = UndoTracker()
        file_path = tmp_path / "file.txt"
        file_path.write_text("content", encoding="utf-8")
        tracker._stack.append((str(file_path), "original"))

        original_open = builtins.open

        def _mock_open(*args: Any, **kwargs: Any) -> Any:
            if len(args) > 0 and isinstance(args[0], str) and "file.txt" in args[0]:
                raise OSError("permission denied")
            return original_open(*args, **kwargs)

        monkeypatch.setattr("builtins.open", _mock_open)
        success, message = tracker.undo()
        assert success is False
        assert "撤销失败" in message

    def test_undo_file_already_deleted(self, tmp_path: Path) -> None:
        """撤销新建文件但文件已不存在时返回成功。"""
        tracker = UndoTracker()
        non_existent = str(tmp_path / "gone.txt")
        tracker._stack.append((non_existent, None))
        success, message = tracker.undo()
        assert success is True
        assert "已删除新建" in message

    def test_undo_restores_parent_dir(self, tmp_path: Path) -> None:
        """撤销时若父目录不存在则自动创建。"""
        tracker = UndoTracker()
        nested_path = tmp_path / "new_dir" / "file.txt"
        tracker._stack.append((str(nested_path), "content"))
        success, message = tracker.undo()
        assert success is True
        assert nested_path.read_text(encoding="utf-8") == "content"

    def test_read_file_not_exist(self, tmp_path: Path) -> None:
        """_read_file 读取不存在的文件返回 None。"""
        tracker = UndoTracker()
        result = tracker.read_file(str(tmp_path / "nonexistent.txt"))
        assert result is None

    def test_read_file_with_content(self, tmp_path: Path) -> None:
        """_read_file 读取存在的文件返回内容。"""
        tracker = UndoTracker()
        file_path = tmp_path / "file.txt"
        file_path.write_text("hello world", encoding="utf-8")
        result = tracker.read_file(str(file_path))
        assert result == "hello world"

    def test_read_file_os_error(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """_read_file 遇到 OSError 返回 None。"""
        tracker = UndoTracker()
        file_path = tmp_path / "file.txt"
        file_path.write_text("content", encoding="utf-8")

        original_open = builtins.open

        def _mock_open(*args: Any, **kwargs: Any) -> Any:
            if len(args) > 0 and isinstance(args[0], str) and "file.txt" in args[0]:
                raise OSError("permission denied")
            return original_open(*args, **kwargs)

        monkeypatch.setattr("builtins.open", _mock_open)
        result = tracker.read_file(str(file_path))
        assert result is None

    def test_mark_turn_start(self) -> None:
        """mark_turn_start 记录当前栈长度到轮次边界。"""
        tracker = UndoTracker()
        assert tracker._turn_boundaries == []
        tracker.mark_turn_start()  # 第 1 轮开始，栈长度=0
        assert tracker._turn_boundaries == [0]
        tracker._stack.append(("file1", None))
        tracker.mark_turn_start()  # 第 2 轮开始，栈长度=1
        assert tracker._turn_boundaries == [0, 1]
        tracker._stack.append(("file2", "old"))
        tracker.mark_turn_start()  # 第 3 轮开始，栈长度=2
        assert tracker._turn_boundaries == [0, 1, 2]

    def test_undo_to_turn_basic(self, tmp_path: Path) -> None:
        """undo_to_turn 撤销目标轮次之后的所有文件操作。"""
        tracker = UndoTracker()
        # 第 1 轮
        tracker.mark_turn_start()
        file1 = tmp_path / "file1.txt"
        file1.write_text("new1", encoding="utf-8")
        tracker._stack.append((str(file1), None))
        # 第 2 轮
        tracker.mark_turn_start()
        file2 = tmp_path / "file2.txt"
        file2.write_text("new2", encoding="utf-8")
        tracker._stack.append((str(file2), "old2"))
        # 第 3 轮
        tracker.mark_turn_start()
        file3 = tmp_path / "file3.txt"
        file3.write_text("new3", encoding="utf-8")
        tracker._stack.append((str(file3), None))

        # 回退到第 1 轮：撤销第 2、3 轮的文件操作
        undone, failed = tracker.undo_to_turn(1)
        assert undone == 2
        assert failed == 0
        assert not file3.exists()
        assert file2.read_text(encoding="utf-8") == "old2"
        assert file1.exists()  # 第 1 轮的文件保留
        assert len(tracker._stack) == 1
        assert tracker._turn_boundaries == [0]

    def test_undo_to_turn_no_boundaries(self) -> None:
        """undo_to_turn 无轮次边界时返回 (0, 0)。"""
        tracker = UndoTracker()
        undone, failed = tracker.undo_to_turn(1)
        assert undone == 0
        assert failed == 0

    def test_undo_to_turn_invalid_turn(self) -> None:
        """undo_to_turn 轮次号超出范围时返回 (0, 0)。"""
        tracker = UndoTracker()
        tracker.mark_turn_start()
        undone, failed = tracker.undo_to_turn(0)  # 太小
        assert undone == 0
        undone, failed = tracker.undo_to_turn(2)  # 太大
        assert undone == 0

    def test_undo_to_turn_os_error(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """undo_to_turn 遇到 OSError 时计入 failed_count。"""
        tracker = UndoTracker()
        tracker.mark_turn_start()
        file1 = tmp_path / "file1.txt"
        file1.write_text("new1", encoding="utf-8")
        tracker._stack.append((str(file1), "old1"))
        tracker.mark_turn_start()
        file2 = tmp_path / "file2.txt"
        file2.write_text("new2", encoding="utf-8")
        tracker._stack.append((str(file2), "old2"))

        original_open = builtins.open

        def _mock_open(*args: Any, **kwargs: Any) -> Any:
            if len(args) > 0 and isinstance(args[0], str) and "file2.txt" in args[0]:
                raise OSError("permission denied")
            return original_open(*args, **kwargs)

        monkeypatch.setattr("builtins.open", _mock_open)
        # 回退到第 1 轮：撤销第 2 轮的 file2（会失败）
        undone, failed = tracker.undo_to_turn(1)
        assert undone == 0  # file2 恢复失败
        assert failed == 1

    def test_undo_to_turn_multi_turn(self, tmp_path: Path) -> None:
        """多轮操作后回退到第1轮，验证后续轮次的文件变更被撤销。"""
        tracker = UndoTracker()
        # 第 1 轮：创建 file1
        tracker.mark_turn_start()
        file1 = tmp_path / "file1.txt"
        file1.write_text("content1", encoding="utf-8")
        tracker._stack.append((str(file1), None))
        # 第 2 轮：修改 file1 并创建 file2
        tracker.mark_turn_start()
        file1.write_text("modified1", encoding="utf-8")
        tracker._stack.append((str(file1), "content1"))
        file2 = tmp_path / "file2.txt"
        file2.write_text("content2", encoding="utf-8")
        tracker._stack.append((str(file2), None))
        # 第 3 轮：修改 file2 并创建 file3
        tracker.mark_turn_start()
        file2.write_text("modified2", encoding="utf-8")
        tracker._stack.append((str(file2), "content2"))
        file3 = tmp_path / "file3.txt"
        file3.write_text("content3", encoding="utf-8")
        tracker._stack.append((str(file3), None))

        # 回退到第 1 轮：撤销第 2、3 轮共 4 个文件操作
        undone, failed = tracker.undo_to_turn(1)
        assert undone == 4
        assert failed == 0
        # 第 1 轮的文件保留，内容恢复为创建时的状态
        assert file1.exists()
        assert file1.read_text(encoding="utf-8") == "content1"
        # 第 2、3 轮创建的文件被删除
        assert not file2.exists()
        assert not file3.exists()
        # 栈和轮次边界截断到第 1 轮
        assert len(tracker._stack) == 1
        assert tracker._turn_boundaries == [0]


# ============================================================================
# TestUndoToTurnEdgeCases
# ============================================================================


class TestUndoToTurnEdgeCases:
    """undo_to_turn 边界情况测试。"""

    def test_undo_to_turn_last_turn_keeps_all(self, tmp_path: Path) -> None:
        """undo_to_turn 目标为最后一轮时保留全部操作。"""
        tracker = UndoTracker()
        tracker.mark_turn_start()
        file1 = tmp_path / "f1.txt"
        file1.write_text("c1", encoding="utf-8")
        tracker._stack.append((str(file1), None))
        tracker.mark_turn_start()
        file2 = tmp_path / "f2.txt"
        file2.write_text("c2", encoding="utf-8")
        tracker._stack.append((str(file2), None))

        # 回退到第 2 轮（最后一轮），保留全部
        undone, failed = tracker.undo_to_turn(2)
        assert undone == 0
        assert failed == 0
        assert file1.exists()
        assert file2.exists()
        assert len(tracker._stack) == 2

    def test_undo_to_turn_new_file_deletion_os_error(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """undo_to_turn 撤销新建文件删除时 OSError 计入 failed。"""
        tracker = UndoTracker()
        tracker.mark_turn_start()  # 第 1 轮开始，栈长度=0
        tracker.mark_turn_start()  # 第 2 轮开始，栈长度=0
        # 第 2 轮的操作（新建文件）
        file1 = tmp_path / "del_target.txt"
        file1.write_text("content", encoding="utf-8")
        tracker._stack.append((str(file1), None))  # 栈长度=1

        original_remove = os.remove

        def _mock_remove(path: str) -> None:
            if "del_target.txt" in str(path):
                raise OSError("permission denied")
            return original_remove(path)

        monkeypatch.setattr(os, "remove", _mock_remove)
        # 回退到第 1 轮：撤销第 2 轮的 file1（删除会失败）
        undone, failed = tracker.undo_to_turn(1)
        assert undone == 0
        assert failed == 1


# ============================================================================
# TestTrackedToolWrapper
# ============================================================================


class TestTrackedToolWrapper:
    """TrackedToolWrapper 工具包装器测试。"""

    def test_wrapper_initialization(self, tmp_path: Path) -> None:
        """包装器初始化时复制 name 和 description。"""
        tool = _MockTool()
        tracker = UndoTracker()
        wrapper = TrackedToolWrapper(tool, tracker, str(tmp_path))
        assert wrapper.name == "mock_tool"
        assert wrapper.description == "Mock tool for testing"

    def test_wrapper_get_parameters(self, tmp_path: Path) -> None:
        """get_parameters 委托给原始工具。"""
        tool = _MockTool()
        tracker = UndoTracker()
        wrapper = TrackedToolWrapper(tool, tracker, str(tmp_path))
        params = wrapper.get_parameters()
        assert params == {"type": "object", "properties": {}}

    async def test_wrapper_execute_records_and_delegates(self, tmp_path: Path) -> None:
        """execute 记录原内容并委托给原始工具。"""
        file_path = tmp_path / "target.txt"
        file_path.write_text("old content", encoding="utf-8")
        tool = _MockTool()
        tracker = UndoTracker()
        wrapper = TrackedToolWrapper(tool, tracker, str(tmp_path))
        result = await wrapper.execute({"path": "target.txt"})
        assert result.success is True
        assert result.data == "mock result"
        assert tool.execute_called is True
        # 撤销栈应记录一条
        assert len(tracker._stack) == 1
        abs_path, old_content = tracker._stack[0]
        assert old_content == "old content"

    async def test_wrapper_execute_no_path(self, tmp_path: Path) -> None:
        """execute 无 path 参数时不记录撤销栈但仍委托执行。"""
        tool = _MockTool()
        tracker = UndoTracker()
        wrapper = TrackedToolWrapper(tool, tracker, str(tmp_path))
        result = await wrapper.execute({})
        assert result.success is True
        assert result.data == "mock result"
        assert len(tracker._stack) == 0

    async def test_wrapper_execute_new_file(self, tmp_path: Path) -> None:
        """execute 对新文件记录 old_content 为 None。"""
        tool = _MockTool()
        tracker = UndoTracker()
        wrapper = TrackedToolWrapper(tool, tracker, str(tmp_path))
        await wrapper.execute({"path": "brand_new.txt"})
        assert len(tracker._stack) == 1
        _, old_content = tracker._stack[0]
        assert old_content is None

    def test_wrapper_to_openai_format(self, tmp_path: Path) -> None:
        """to_openai_format 委托给原始工具。"""
        tool = _MockTool()
        tracker = UndoTracker()
        wrapper = TrackedToolWrapper(tool, tracker, str(tmp_path))
        fmt = wrapper.to_openai_format()
        assert fmt["type"] == "function"
        assert fmt["function"]["name"] == "mock_tool"

    def test_wrapper_to_anthropic_format(self, tmp_path: Path) -> None:
        """to_anthropic_format 委托给原始工具。"""
        tool = _MockTool()
        tracker = UndoTracker()
        wrapper = TrackedToolWrapper(tool, tracker, str(tmp_path))
        fmt = wrapper.to_anthropic_format()
        assert fmt["name"] == "mock_tool"

    async def test_wrapper_execute_absolute_path(self, tmp_path: Path) -> None:
        """execute 处理绝对路径。"""
        file_path = tmp_path / "abs_target.txt"
        file_path.write_text("abs content", encoding="utf-8")
        tool = _MockTool()
        tracker = UndoTracker()
        wrapper = TrackedToolWrapper(tool, tracker, str(tmp_path))
        await wrapper.execute({"path": str(file_path)})
        assert len(tracker._stack) == 1
        abs_path, old_content = tracker._stack[0]
        assert old_content == "abs content"


# ============================================================================
# TestTrackedToolWrapperUndoTracking
# ============================================================================


class TestTrackedToolWrapperUndoTracking:
    """TrackedToolWrapper._execute 撤销追踪测试。"""

    async def test_undo_recorded_when_tool_modifies_existing_file(
        self, tmp_path: Path
    ) -> None:
        """工具修改已存在文件时，撤销栈记录原内容。"""
        file_path = tmp_path / "existing.txt"
        file_path.write_text("original content", encoding="utf-8")
        tool = _MockTool()
        tracker = UndoTracker()
        wrapper = TrackedToolWrapper(tool, tracker, str(tmp_path))

        await wrapper.execute({"path": "existing.txt"})

        assert len(tracker._stack) == 1
        abs_path, old_content = tracker._stack[0]
        assert old_content == "original content"
        assert os.path.realpath(str(file_path)) == abs_path

    async def test_undo_recorded_when_tool_creates_new_file(
        self, tmp_path: Path
    ) -> None:
        """工具创建新文件时，撤销栈记录 old_content 为 None。"""
        tool = _MockTool()
        tracker = UndoTracker()
        wrapper = TrackedToolWrapper(tool, tracker, str(tmp_path))

        await wrapper.execute({"path": "brand_new_file.txt"})

        assert len(tracker._stack) == 1
        _, old_content = tracker._stack[0]
        assert old_content is None

    async def test_undo_recorded_before_tool_execution(self, tmp_path: Path) -> None:
        """撤销信息在工具执行前记录（即使工具失败也保留撤销信息）。"""
        file_path = tmp_path / "target.txt"
        file_path.write_text("before", encoding="utf-8")
        tool = _FailingTool()
        tracker = UndoTracker()
        wrapper = TrackedToolWrapper(tool, tracker, str(tmp_path))

        result = await wrapper.execute({"path": "target.txt"})

        # 工具失败，但撤销信息已记录
        assert result.success is False
        assert len(tracker._stack) == 1
        _, old_content = tracker._stack[0]
        assert old_content == "before"

    async def test_no_undo_recorded_without_path(self, tmp_path: Path) -> None:
        """无 path 参数时不记录撤销信息。"""
        tool = _MockTool()
        tracker = UndoTracker()
        wrapper = TrackedToolWrapper(tool, tracker, str(tmp_path))

        await wrapper.execute({"other_arg": "value"})

        assert len(tracker._stack) == 0
        assert tool.execute_called is True

    async def test_undo_recorded_with_absolute_path(self, tmp_path: Path) -> None:
        """绝对路径也正确记录撤销信息。"""
        file_path = tmp_path / "abs_target.txt"
        file_path.write_text("abs content", encoding="utf-8")
        tool = _MockTool()
        tracker = UndoTracker()
        wrapper = TrackedToolWrapper(tool, tracker, str(tmp_path))

        await wrapper.execute({"path": str(file_path)})

        assert len(tracker._stack) == 1
        abs_path, old_content = tracker._stack[0]
        assert old_content == "abs content"
        assert abs_path == os.path.realpath(str(file_path))


# ============================================================================
# TestTrackedToolWrapperGitAutoCommit
# ============================================================================


class TestTrackedToolWrapperGitAutoCommit:
    """TrackedToolWrapper._execute git 自动提交测试。"""

    async def test_git_auto_commit_called_on_success(self, tmp_path: Path) -> None:
        """工具执行成功后调用 git_mgr.auto_commit。"""
        file_path = tmp_path / "commit_target.txt"
        file_path.write_text("old", encoding="utf-8")
        tool = _MockTool(ToolResult.ok("written"))
        tracker = UndoTracker()
        git_mgr = _make_mock_git_manager(is_repo=True)
        wrapper = TrackedToolWrapper(
            tool,
            tracker,
            str(tmp_path),
            git_manager=git_mgr,
            auto_commit_enabled=True,
        )

        await wrapper.execute({"path": "commit_target.txt"})

        git_mgr.auto_commit.assert_called_once()
        args, kwargs = git_mgr.auto_commit.call_args
        commit_message = args[0] if args else kwargs.get("message")
        assert "[codepilot]" in commit_message
        assert "update" in commit_message

    async def test_git_auto_commit_add_action_for_new_file(
        self, tmp_path: Path
    ) -> None:
        """新文件提交信息使用 'add' 动作。"""
        tool = _MockTool(ToolResult.ok("created"))
        tracker = UndoTracker()
        git_mgr = _make_mock_git_manager(is_repo=True)
        wrapper = TrackedToolWrapper(
            tool,
            tracker,
            str(tmp_path),
            git_manager=git_mgr,
            auto_commit_enabled=True,
        )

        await wrapper.execute({"path": "new_file_for_commit.txt"})

        git_mgr.auto_commit.assert_called_once()
        args, _ = git_mgr.auto_commit.call_args
        commit_message = args[0]
        assert "add" in commit_message

    async def test_no_git_commit_when_tool_fails(self, tmp_path: Path) -> None:
        """工具执行失败时不调用 git auto_commit。"""
        file_path = tmp_path / "fail_target.txt"
        file_path.write_text("old", encoding="utf-8")
        tool = _FailingTool()
        tracker = UndoTracker()
        git_mgr = _make_mock_git_manager(is_repo=True)
        wrapper = TrackedToolWrapper(
            tool,
            tracker,
            str(tmp_path),
            git_manager=git_mgr,
            auto_commit_enabled=True,
        )

        result = await wrapper.execute({"path": "fail_target.txt"})

        assert result.success is False
        git_mgr.auto_commit.assert_not_called()

    async def test_no_git_commit_when_auto_commit_disabled(
        self, tmp_path: Path
    ) -> None:
        """auto_commit_enabled=False 时不调用 git auto_commit。"""
        tool = _MockTool(ToolResult.ok("ok"))
        tracker = UndoTracker()
        git_mgr = _make_mock_git_manager(is_repo=True)
        wrapper = TrackedToolWrapper(
            tool,
            tracker,
            str(tmp_path),
            git_manager=git_mgr,
            auto_commit_enabled=False,
        )

        await wrapper.execute({"path": "target.txt"})

        git_mgr.auto_commit.assert_not_called()

    async def test_no_git_commit_when_not_git_repo(self, tmp_path: Path) -> None:
        """非 git 仓库时不调用 git auto_commit。"""
        tool = _MockTool(ToolResult.ok("ok"))
        tracker = UndoTracker()
        git_mgr = _make_mock_git_manager(is_repo=False)
        wrapper = TrackedToolWrapper(
            tool,
            tracker,
            str(tmp_path),
            git_manager=git_mgr,
            auto_commit_enabled=True,
        )

        await wrapper.execute({"path": "target.txt"})

        git_mgr.auto_commit.assert_not_called()

    async def test_no_git_commit_when_no_git_manager(self, tmp_path: Path) -> None:
        """git_manager 为 None 时不调用 git auto_commit。"""
        tool = _MockTool(ToolResult.ok("ok"))
        tracker = UndoTracker()
        wrapper = TrackedToolWrapper(
            tool,
            tracker,
            str(tmp_path),
            git_manager=None,
            auto_commit_enabled=True,
        )

        result = await wrapper.execute({"path": "target.txt"})

        assert result.success is True

    async def test_no_git_commit_without_path(self, tmp_path: Path) -> None:
        """无 path 参数时不调用 git auto_commit。"""
        tool = _MockTool(ToolResult.ok("ok"))
        tracker = UndoTracker()
        git_mgr = _make_mock_git_manager(is_repo=True)
        wrapper = TrackedToolWrapper(
            tool,
            tracker,
            str(tmp_path),
            git_manager=git_mgr,
            auto_commit_enabled=True,
        )

        await wrapper.execute({})

        git_mgr.auto_commit.assert_not_called()

    async def test_git_auto_commit_failure_returns_result_normally(
        self, tmp_path: Path
    ) -> None:
        """git auto_commit 返回 None（失败）时，工具结果仍正常返回。"""
        file_path = tmp_path / "target.txt"
        file_path.write_text("old", encoding="utf-8")
        tool = _MockTool(ToolResult.ok("written"))
        tracker = UndoTracker()
        git_mgr = _make_mock_git_manager(is_repo=True, auto_commit_result=None)
        wrapper = TrackedToolWrapper(
            tool,
            tracker,
            str(tmp_path),
            git_manager=git_mgr,
            auto_commit_enabled=True,
        )

        result = await wrapper.execute({"path": "target.txt"})

        # auto_commit 被调用但返回 None，工具结果仍正常返回
        git_mgr.auto_commit.assert_called_once()
        assert result.success is True
        assert result.data == "written"

    async def test_git_auto_commit_exception_propagates(self, tmp_path: Path) -> None:
        """git auto_commit 抛出非预期异常时，异常传播（无 try/except 包装）。"""
        file_path = tmp_path / "target.txt"
        file_path.write_text("old", encoding="utf-8")
        tool = _MockTool(ToolResult.ok("written"))
        tracker = UndoTracker()
        git_mgr = _make_mock_git_manager(is_repo=True)
        git_mgr.auto_commit = AsyncMock(side_effect=RuntimeError("unexpected"))
        wrapper = TrackedToolWrapper(
            tool,
            tracker,
            str(tmp_path),
            git_manager=git_mgr,
            auto_commit_enabled=True,
        )

        with pytest.raises(RuntimeError, match="unexpected"):
            await wrapper.execute({"path": "target.txt"})


# ============================================================================
# TestMCPToolWrapper
# ============================================================================


class TestMCPToolWrapper:
    """MCPToolWrapper 测试。"""

    def test_init_with_name_and_description(self) -> None:
        """初始化时从 mcp_tool 字典提取 name 和 description。"""
        mcp_tool = {"name": "test_tool", "description": "A test tool"}
        mcp_manager = MagicMock()
        wrapper = MCPToolWrapper(mcp_tool, mcp_manager)
        assert wrapper.name == "test_tool"
        assert wrapper.description == "A test tool"

    def test_init_without_description_defaults_empty(self) -> None:
        """mcp_tool 无 description 时默认为空字符串。"""
        mcp_tool = {"name": "no_desc_tool"}
        mcp_manager = MagicMock()
        wrapper = MCPToolWrapper(mcp_tool, mcp_manager)
        assert wrapper.name == "no_desc_tool"
        assert wrapper.description == ""

    def test_get_parameters_with_input_schema(self) -> None:
        """get_parameters 返回 mcp_tool 中的 input_schema。"""
        schema = {
            "type": "object",
            "properties": {"x": {"type": "string"}},
        }
        mcp_tool = {"name": "tool", "input_schema": schema}
        mcp_manager = MagicMock()
        wrapper = MCPToolWrapper(mcp_tool, mcp_manager)
        params = wrapper.get_parameters()
        assert params == schema

    def test_get_parameters_without_input_schema_defaults(self) -> None:
        """无 input_schema 时返回默认空 schema。"""
        mcp_tool = {"name": "tool"}
        mcp_manager = MagicMock()
        wrapper = MCPToolWrapper(mcp_tool, mcp_manager)
        params = wrapper.get_parameters()
        assert params == {"type": "object", "properties": {}}

    async def test_execute_success(self) -> None:
        """execute 成功时返回 ToolResult.ok。"""
        mcp_tool = {"name": "success_tool"}
        mcp_manager = MagicMock()
        mcp_manager.call_tool = AsyncMock(return_value="success result")
        wrapper = MCPToolWrapper(mcp_tool, mcp_manager)

        result = await wrapper.execute({"arg": "value"})

        assert result.success is True
        assert result.data == "success result"
        mcp_manager.call_tool.assert_called_once_with("success_tool", {"arg": "value"})

    async def test_execute_error_result(self) -> None:
        """execute 返回 Error 前缀时返回 ToolResult.fail。"""
        mcp_tool = {"name": "error_tool"}
        mcp_manager = MagicMock()
        mcp_manager.call_tool = AsyncMock(return_value="Error: something failed")
        wrapper = MCPToolWrapper(mcp_tool, mcp_manager)

        result = await wrapper.execute({})

        assert result.success is False
        assert "Error" in result.error

    async def test_execute_non_string_result(self) -> None:
        """execute 返回非字符串时转为字符串成功结果。"""
        mcp_tool = {"name": "obj_tool"}
        mcp_manager = MagicMock()
        mcp_manager.call_tool = AsyncMock(return_value={"key": "value"})
        wrapper = MCPToolWrapper(mcp_tool, mcp_manager)

        result = await wrapper.execute({})

        assert result.success is True
        assert "key" in result.data

    async def test_execute_delegates_to_self_execute(self) -> None:
        """_execute 委托给 execute 方法。"""
        mcp_tool = {"name": "delegate_tool"}
        mcp_manager = MagicMock()
        mcp_manager.call_tool = AsyncMock(return_value="ok")
        wrapper = MCPToolWrapper(mcp_tool, mcp_manager)

        result = await wrapper._execute({})

        assert result.success is True


# ============================================================================
# TestToolRegistration
# ============================================================================


class TestToolRegistration:
    """工具注册完整性测试。"""

    def test_all_builtin_tools_registered(self, tmp_path: Path) -> None:
        """App 初始化后所有内置工具均注册。"""
        config = _make_config(tmp_path)
        app = App(config)
        tool_names = {t.name for t in app.tool_registry.list_tools()}
        expected_tools = {
            "read_file",
            "write_file",
            "edit_file",
            "list_files",
            "shell_exec",
            "search_code",
            "web_fetch",
            "get_context",
            "diagnose",
            "plan",
        }
        assert expected_tools.issubset(tool_names)

    def test_write_file_and_edit_file_are_wrapped(self, tmp_path: Path) -> None:
        """write_file 和 edit_file 被 TrackedToolWrapper 包装。"""
        config = _make_config(tmp_path)
        app = App(config)
        write_tool = app.tool_registry.get("write_file")
        edit_tool = app.tool_registry.get("edit_file")
        assert isinstance(write_tool, TrackedToolWrapper)
        assert isinstance(edit_tool, TrackedToolWrapper)

    def test_read_file_not_wrapped(self, tmp_path: Path) -> None:
        """read_file 不被 TrackedToolWrapper 包装（只读操作无需撤销追踪）。"""
        config = _make_config(tmp_path)
        app = App(config)
        read_tool = app.tool_registry.get("read_file")
        assert read_tool is not None
        assert not isinstance(read_tool, TrackedToolWrapper)

    def test_tool_registry_has_10_tools(self, tmp_path: Path) -> None:
        """默认工具注册表包含 10 个工具。"""
        config = _make_config(tmp_path)
        app = App(config)
        tools = app.tool_registry.list_tools()
        assert len(tools) == 10

    def test_wrapped_tools_share_undo_tracker(self, tmp_path: Path) -> None:
        """被包装的工具共享 App 的 undo_tracker。"""
        config = _make_config(tmp_path)
        app = App(config)
        write_tool = app.tool_registry.get("write_file")
        edit_tool = app.tool_registry.get("edit_file")
        assert isinstance(write_tool, TrackedToolWrapper)
        assert isinstance(edit_tool, TrackedToolWrapper)
        assert write_tool._undo_tracker is app.undo_tracker
        assert edit_tool._undo_tracker is app.undo_tracker

    def test_wrapped_tools_have_git_manager(self, tmp_path: Path) -> None:
        """被包装的工具持有 App 的 git_manager 引用。"""
        config = _make_config(tmp_path)
        app = App(config)
        write_tool = app.tool_registry.get("write_file")
        assert isinstance(write_tool, TrackedToolWrapper)
        assert write_tool._git_manager is app.git_manager


# ============================================================================
# TestCreateAppFactory
# ============================================================================


class TestCreateAppFactory:
    """create_app 工厂函数测试。"""

    async def test_create_app_returns_app_instance(self, tmp_path: Path) -> None:
        """create_app 返回 App 实例。"""
        config = _make_config(tmp_path)
        app = await create_app(config)
        assert isinstance(app, App)
        assert app.config is config

    async def test_create_app_calls_init_git(self, tmp_path: Path) -> None:
        """create_app 调用 _init_git 异步初始化 GitManager。"""
        config = _make_config(tmp_path)
        with patch.object(App, "_init_git", new_callable=AsyncMock) as mock_init_git:
            app = await create_app(config)
            mock_init_git.assert_called_once()
        assert isinstance(app, App)

    async def test_create_app_with_anthropic_provider(self, tmp_path: Path) -> None:
        """create_app 支持 anthropic provider。"""
        config = _make_config(tmp_path, provider="anthropic")
        app = await create_app(config)
        from codepilot.providers._impl.anthropic import AnthropicProvider

        assert isinstance(app.provider, AnthropicProvider)

    async def test_create_app_with_auto_commit_enabled(self, tmp_path: Path) -> None:
        """create_app 在 auto_commit 启用时正确配置 TrackedToolWrapper。"""
        config = _make_config(tmp_path)
        config.git.auto_commit = True
        app = await create_app(config)
        write_tool = app.tool_registry.get("write_file")
        assert isinstance(write_tool, TrackedToolWrapper)
        assert write_tool._auto_commit_enabled is True

    async def test_create_app_with_auto_commit_disabled(self, tmp_path: Path) -> None:
        """create_app 在 auto_commit 禁用时正确配置 TrackedToolWrapper。"""
        config = _make_config(tmp_path)
        config.git.auto_commit = False
        app = await create_app(config)
        write_tool = app.tool_registry.get("write_file")
        assert isinstance(write_tool, TrackedToolWrapper)
        assert write_tool._auto_commit_enabled is False

    async def test_create_app_with_mcp_servers(self, tmp_path: Path) -> None:
        """create_app 配置 MCP 服务器时初始化 MCPClientManager。"""
        config = _make_config(tmp_path)
        config.mcp_servers = {"test_server": {"command": "echo", "args": ["hello"]}}
        app = await create_app(config)
        assert app.mcp_manager is not None

    async def test_create_app_without_mcp_servers(self, tmp_path: Path) -> None:
        """create_app 未配置 MCP 服务器时 mcp_manager 为 None。"""
        config = _make_config(tmp_path)
        config.mcp_servers = {}
        app = await create_app(config)
        assert app.mcp_manager is None


# ============================================================================
# TestHookRegistry
# ============================================================================


class TestHookRegistry:
    """_create_hook_registry 覆盖测试。"""

    def test_hook_registry_with_auto_lint(self, tmp_path: Path) -> None:
        """auto_lint=True 时注册 LintHook。"""
        config = _make_config(tmp_path)
        config.hooks.auto_lint = True
        config.hooks.auto_git_commit = False
        app = App(config)
        # hook_registry 应包含一个 LintHook
        assert len(app.hook_registry._hooks) >= 1
        hook_names = [h.name() for h in app.hook_registry._hooks]
        assert "auto_lint" in hook_names

    def test_hook_registry_with_auto_git_commit(self, tmp_path: Path) -> None:
        """auto_git_commit=True 且 git.auto_commit=True 时注册 GitCommitHook。"""
        config = _make_config(tmp_path)
        config.hooks.auto_lint = False
        config.hooks.auto_git_commit = True
        config.git.auto_commit = True
        app = App(config)
        hook_names = [h.name() for h in app.hook_registry._hooks]
        assert "auto_git_commit" in hook_names

    def test_hook_registry_no_git_commit_when_disabled(self, tmp_path: Path) -> None:
        """auto_git_commit=True 但 git.auto_commit=False 时不注册 GitCommitHook。"""
        config = _make_config(tmp_path)
        config.hooks.auto_lint = False
        config.hooks.auto_git_commit = True
        config.git.auto_commit = False
        app = App(config)
        hook_names = [h.name() for h in app.hook_registry._hooks]
        assert "auto_git_commit" not in hook_names

    def test_hook_registry_both_disabled(self, tmp_path: Path) -> None:
        """auto_lint=False 且 auto_git_commit=False 时无 Hook 注册。"""
        config = _make_config(tmp_path)
        config.hooks.auto_lint = False
        config.hooks.auto_git_commit = False
        app = App(config)
        assert len(app.hook_registry._hooks) == 0

    def test_hook_registry_both_enabled(self, tmp_path: Path) -> None:
        """auto_lint=True 且 auto_git_commit=True + git.auto_commit=True
        时两个 Hook 都注册。"""
        config = _make_config(tmp_path)
        config.hooks.auto_lint = True
        config.hooks.auto_git_commit = True
        config.git.auto_commit = True
        app = App(config)
        hook_names = [h.name() for h in app.hook_registry._hooks]
        assert "auto_lint" in hook_names
        assert "auto_git_commit" in hook_names


# ============================================================================
# TestRepoMapperCreation
# ============================================================================


class TestRepoMapperCreation:
    """_create_repo_mapper 覆盖测试。"""

    def test_repo_mapper_exception_returns_none(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """_create_repo_mapper 在 RepoMapper 构造异常时返回 None。"""
        config = _make_config(tmp_path)
        config.repomap.enabled = True

        from codepilot import repomap as repomap_module

        def _raise_error(**kwargs: Any) -> None:
            raise RuntimeError("tree-sitter not available")

        monkeypatch.setattr(repomap_module.RepoMapper, "__init__", _raise_error)
        app = App(config)
        assert app.repo_mapper is None

    def test_repo_mapper_not_available_returns_none(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """_create_repo_mapper 在 is_available() 返回 False 时返回 None。"""
        config = _make_config(tmp_path)
        config.repomap.enabled = True

        from codepilot import repomap as repomap_module

        original_init = repomap_module.RepoMapper.__init__

        def _mock_init(self: Any, **kwargs: Any) -> None:
            original_init(self, **kwargs)

        monkeypatch.setattr(
            repomap_module.RepoMapper, "is_available", lambda self: False
        )
        app = App(config)
        assert app.repo_mapper is None


# ============================================================================
# TestGitIntegration
# ============================================================================


class TestGitIntegration:
    """Git 集成相关测试。"""

    def test_git_manager_initialized(self, tmp_path: Path) -> None:
        """App 初始化时创建 GitManager。"""
        config = _make_config(tmp_path)
        app = App(config)
        assert app.git_manager is not None

    async def test_tracked_tool_wrapper_auto_commit(self, tmp_path: Path) -> None:
        """TrackedToolWrapper 在 auto_commit 启用且 git 仓库中自动提交。"""
        # 初始化 git 仓库
        subprocess.run(["git", "init"], cwd=tmp_path, capture_output=True, check=True)
        subprocess.run(
            ["git", "config", "user.email", "test@test.com"],
            cwd=tmp_path,
            capture_output=True,
            check=True,
        )
        subprocess.run(
            ["git", "config", "user.name", "test"],
            cwd=tmp_path,
            capture_output=True,
            check=True,
        )

        config = _make_config(tmp_path)
        config.git.auto_commit = True
        app = await create_app(config)

        # 获取 write_file 工具（应为 TrackedToolWrapper）
        write_tool = app.tool_registry.get("write_file")
        assert isinstance(write_tool, TrackedToolWrapper)
        assert write_tool._auto_commit_enabled is True

    def test_tracked_tool_wrapper_no_auto_commit_when_disabled(
        self, tmp_path: Path
    ) -> None:
        """TrackedToolWrapper 在 auto_commit 禁用时不自动提交。"""
        config = _make_config(tmp_path)
        config.git.auto_commit = False
        app = App(config)

        write_tool = app.tool_registry.get("write_file")
        assert isinstance(write_tool, TrackedToolWrapper)
        assert write_tool._auto_commit_enabled is False
