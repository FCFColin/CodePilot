"""app 模块扩展单元测试。

覆盖 test_app.py 未覆盖的路径：
- TrackedToolWrapper._execute 的撤销追踪、git 自动提交、工具失败、git 失败降级
- --no-approve 审计日志、ACTIVE_SESSIONS 生命周期、shutdown_telemetry
- 会话恢复、工具注册完整性、create_app 工厂、provider 初始化错误、退出清理
- _UICallbackWithCost、MCPToolWrapper、/cost /debug /mcp /memory 命令
- _build_system_prompt、_recreate_provider_and_loop

使用 mock 隔离 git 操作、audit_logger、telemetry，tmp_path 隔离文件系统。
"""

from __future__ import annotations

import os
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
    _UICallbackWithCost,
    create_app,
)
from codepilot.exceptions import CodePilotError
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
# TestNoApproveAuditLog
# ============================================================================


class TestNoApproveAuditLog:
    """--no-approve 标志触发 audit_logger.log_yolo_toggle 测试。"""

    def test_no_approve_triggers_audit_log(self, tmp_path: Path) -> None:
        """require_approval_for 为空时触发 audit_logger.log_yolo_toggle。"""
        config = _make_config(tmp_path)
        config.security.require_approval_for = []

        with patch("codepilot.audit.audit_logger.log_yolo_toggle") as mock_log:
            App(config)

        mock_log.assert_called_once_with(enabled=True, trigger="--no-approve")

    def test_approve_enabled_does_not_trigger_audit_log(self, tmp_path: Path) -> None:
        """require_approval_for 非空时不触发 audit_logger.log_yolo_toggle。"""
        config = _make_config(tmp_path)
        config.security.require_approval_for = ["file_write", "file_edit"]

        with patch("codepilot.audit.audit_logger.log_yolo_toggle") as mock_log:
            App(config)

        mock_log.assert_not_called()

    def test_no_approve_with_empty_list_triggers_audit(self, tmp_path: Path) -> None:
        """require_approval_for 为空列表（非默认）时触发审计。"""
        config = _make_config(tmp_path)
        config.security.require_approval_for = []

        with patch("codepilot.audit.audit_logger.log_yolo_toggle") as mock_log:
            app = App(config)

        mock_log.assert_called_once_with(enabled=True, trigger="--no-approve")
        # require_approval_for 为空说明 YOLO 模式已通过命令行启用
        assert app.approval.require_approval_for == set()


# ============================================================================
# TestActiveSessionsLifecycle
# ============================================================================


class TestActiveSessionsLifecycle:
    """ACTIVE_SESSIONS.inc()/dec() 生命周期测试。"""

    def test_active_sessions_inc_on_init(self, tmp_path: Path) -> None:
        """App 初始化时调用 ACTIVE_SESSIONS.inc()。"""
        config = _make_config(tmp_path)
        with patch("codepilot.app.ACTIVE_SESSIONS") as mock_sessions:
            App(config)
        mock_sessions.inc.assert_called_once()

    async def test_active_sessions_dec_on_repl_exit(self, tmp_path: Path) -> None:
        """run_repl 退出时调用 ACTIVE_SESSIONS.dec()。"""
        config = _make_config(tmp_path)
        app = App(config)

        # 模拟非 TTY 模式 + EOF 立即退出
        with (
            patch("codepilot.app.show_banner"),
            patch("signal.signal"),
            patch("sys.stdin.isatty", return_value=False),
            patch("sys.stdin.readline", return_value=""),
            patch("codepilot.app.ACTIVE_SESSIONS") as mock_sessions,
            patch("codepilot.telemetry.shutdown_telemetry"),
        ):
            await app.run_repl()

        mock_sessions.dec.assert_called_once()

    async def test_active_sessions_dec_on_repl_exception(self, tmp_path: Path) -> None:
        """run_repl 异常退出时也调用 ACTIVE_SESSIONS.dec()。"""
        config = _make_config(tmp_path)
        app = App(config)

        # 使 readline 抛出非预期异常（在 try 块内，触发 finally）
        with (
            patch("codepilot.app.show_banner"),
            patch("signal.signal"),
            patch("sys.stdin.isatty", return_value=False),
            patch(
                "sys.stdin.readline",
                side_effect=RuntimeError("unexpected crash"),
            ),
            patch("codepilot.app.ACTIVE_SESSIONS") as mock_sessions,
            patch("codepilot.telemetry.shutdown_telemetry"),
            pytest.raises(RuntimeError, match="unexpected crash"),
        ):
            await app.run_repl()

        mock_sessions.dec.assert_called_once()


# ============================================================================
# TestShutdownTelemetry
# ============================================================================


class TestShutdownTelemetry:
    """shutdown_telemetry 在 finally 块中调用测试。"""

    async def test_shutdown_telemetry_called_on_normal_exit(
        self, tmp_path: Path
    ) -> None:
        """run_repl 正常退出时调用 shutdown_telemetry。"""
        config = _make_config(tmp_path)
        app = App(config)

        with (
            patch("codepilot.app.show_banner"),
            patch("signal.signal"),
            patch("sys.stdin.isatty", return_value=False),
            patch("sys.stdin.readline", return_value=""),
            patch("codepilot.telemetry.shutdown_telemetry") as mock_shutdown,
        ):
            await app.run_repl()

        mock_shutdown.assert_called_once()

    async def test_shutdown_telemetry_called_on_exception(self, tmp_path: Path) -> None:
        """run_repl 异常退出时也调用 shutdown_telemetry。"""
        config = _make_config(tmp_path)
        app = App(config)

        # 使 readline 抛出非预期异常（在 try 块内，触发 finally）
        with (
            patch("codepilot.app.show_banner"),
            patch("signal.signal"),
            patch("sys.stdin.isatty", return_value=False),
            patch(
                "sys.stdin.readline",
                side_effect=RuntimeError("crash in loop"),
            ),
            patch("codepilot.telemetry.shutdown_telemetry") as mock_shutdown,
            pytest.raises(RuntimeError, match="crash in loop"),
        ):
            await app.run_repl()

        mock_shutdown.assert_called_once()


# ============================================================================
# TestSessionResumeFromHistory
# ============================================================================


class TestSessionResumeFromHistory:
    """会话恢复测试（补充 test_app.py 中未覆盖的路径）。"""

    async def test_resume_from_history_load_exception(self, tmp_path: Path) -> None:
        """resume_from_history 加载会话抛异常时返回 False。"""
        config = _make_config(tmp_path)
        app = App(config)
        app.session_storage.load = AsyncMock(side_effect=RuntimeError("load failed"))

        result = await app.resume_from_history("some-session-id")

        assert result is False

    async def test_resume_from_history_with_assistant_messages(
        self, tmp_path: Path
    ) -> None:
        """resume_from_history 恢复包含 assistant 角色消息的会话。"""
        from codepilot.session import SessionStorage

        config = _make_config(tmp_path)
        app = App(config)
        # 使用隔离的 sessions 目录避免测试间污染
        app.session_storage = SessionStorage(sessions_dir=tmp_path / "sessions")
        app.session_manager.storage = app.session_storage
        # 保存包含多种角色的历史
        app.session_manager.add_message("user", "问题1")
        app.session_manager.add_message("assistant", "回答1")
        app.session_manager.add_message("user", "问题2")
        app.session_manager.add_message("assistant", "回答2")
        await app.session_manager.save()
        session_id = app.session_manager.get_record()["session_id"]

        await app.context_manager.clear()
        result = await app.resume_from_history(session_id)

        assert result is True
        assert len(app.context_manager.messages) == 4

    async def test_resume_from_history_latest_with_messages(
        self, tmp_path: Path
    ) -> None:
        """resume_from_history 无参数加载最近有消息的会话。"""
        from codepilot.session import SessionStorage

        config = _make_config(tmp_path)
        app = App(config)
        # 使用隔离的 sessions 目录避免测试间污染
        app.session_storage = SessionStorage(sessions_dir=tmp_path / "sessions")
        app.session_manager.storage = app.session_storage
        app.session_manager.add_message("user", "最近会话")
        app.session_manager.add_message("assistant", "最近回答")
        await app.session_manager.save()

        await app.context_manager.clear()
        result = await app.resume_from_history()

        assert result is True
        assert len(app.context_manager.messages) == 2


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
        from codepilot.providers.anthropic import AnthropicProvider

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
# TestProviderInitializationError
# ============================================================================


class TestProviderInitializationError:
    """provider 初始化错误处理测试。"""

    def test_create_provider_unknown_raises_error(self, tmp_path: Path) -> None:
        """_create_provider 对未知 provider 抛出 CodePilotError。"""
        config = _make_config(tmp_path)
        config.provider = "unknown_provider"
        with pytest.raises(CodePilotError, match="未知的 provider"):
            App._create_provider(config)

    def test_app_init_with_unknown_provider_raises(self, tmp_path: Path) -> None:
        """App 初始化时未知 provider 抛出 CodePilotError。"""
        config = _make_config(tmp_path)
        config.provider = "nonexistent"
        with pytest.raises(CodePilotError, match="未知的 provider"):
            App(config)

    def test_create_provider_error_message_lists_available(
        self, tmp_path: Path
    ) -> None:
        """错误信息中列出可用 provider。"""
        config = _make_config(tmp_path)
        config.provider = "invalid"
        with pytest.raises(CodePilotError) as exc_info:
            App._create_provider(config)
        error_msg = str(exc_info.value)
        assert "xunfei" in error_msg
        assert "deepseek" in error_msg
        assert "anthropic" in error_msg


# ============================================================================
# TestCleanupOnExit
# ============================================================================


class TestCleanupOnExit:
    """退出清理测试（资源释放）。"""

    async def test_session_manager_save_called_on_exit(self, tmp_path: Path) -> None:
        """run_repl 退出时调用 session_manager.save()。"""
        config = _make_config(tmp_path)
        app = App(config)
        app.session_manager.save = AsyncMock(return_value=True)

        with (
            patch("codepilot.app.show_banner"),
            patch("signal.signal"),
            patch("sys.stdin.isatty", return_value=False),
            patch("sys.stdin.readline", return_value=""),
            patch("codepilot.telemetry.shutdown_telemetry"),
        ):
            await app.run_repl()

        app.session_manager.save.assert_called_once()

    async def test_mcp_disconnect_called_on_exit(self, tmp_path: Path) -> None:
        """run_repl 退出时调用 mcp_manager.disconnect_all()。"""
        config = _make_config(tmp_path)
        config.mcp_servers = {"test": {"command": "echo"}}
        app = App(config)
        app.mcp_manager = MagicMock()
        app.mcp_manager.disconnect_all = AsyncMock()

        with (
            patch("codepilot.app.show_banner"),
            patch("signal.signal"),
            patch("sys.stdin.isatty", return_value=False),
            patch("sys.stdin.readline", return_value=""),
            patch("codepilot.telemetry.shutdown_telemetry"),
        ):
            await app.run_repl()

        app.mcp_manager.disconnect_all.assert_called_once()

    async def test_mcp_disconnect_failure_handled_gracefully(
        self, tmp_path: Path
    ) -> None:
        """mcp disconnect 失败时不影响其他清理。"""
        config = _make_config(tmp_path)
        app = App(config)
        app.mcp_manager = MagicMock()
        app.mcp_manager.disconnect_all = AsyncMock(
            side_effect=RuntimeError("disconnect failed")
        )
        app.session_manager.save = AsyncMock(return_value=True)

        with (
            patch("codepilot.app.show_banner"),
            patch("signal.signal"),
            patch("sys.stdin.isatty", return_value=False),
            patch("sys.stdin.readline", return_value=""),
            patch("codepilot.telemetry.shutdown_telemetry") as mock_shutdown,
        ):
            # 不应抛异常
            await app.run_repl()

        # 即使 mcp disconnect 失败，shutdown_telemetry 仍被调用
        mock_shutdown.assert_called_once()

    async def test_session_save_failure_handled_gracefully(
        self, tmp_path: Path
    ) -> None:
        """session save 失败时不影响其他清理。"""
        config = _make_config(tmp_path)
        app = App(config)
        app.session_manager.save = AsyncMock(side_effect=OSError("disk full"))

        with (
            patch("codepilot.app.show_banner"),
            patch("signal.signal"),
            patch("sys.stdin.isatty", return_value=False),
            patch("sys.stdin.readline", return_value=""),
            patch("codepilot.telemetry.shutdown_telemetry") as mock_shutdown,
        ):
            # 不应抛异常
            await app.run_repl()

        mock_shutdown.assert_called_once()

    async def test_no_mcp_manager_skip_disconnect(self, tmp_path: Path) -> None:
        """mcp_manager 为 None 时跳过 disconnect。"""
        config = _make_config(tmp_path)
        app = App(config)
        assert app.mcp_manager is None

        with (
            patch("codepilot.app.show_banner"),
            patch("signal.signal"),
            patch("sys.stdin.isatty", return_value=False),
            patch("sys.stdin.readline", return_value=""),
            patch("codepilot.telemetry.shutdown_telemetry"),
        ):
            # 不应抛异常
            await app.run_repl()


# ============================================================================
# TestUICallbackWithCost
# ============================================================================


class TestUICallbackWithCost:
    """_UICallbackWithCost 包装器测试。"""

    async def test_on_usage_records_to_cost_tracker(self, tmp_path: Path) -> None:
        """on_usage 时同步记录到 CostTracker。"""
        config = _make_config(tmp_path)
        delegate = MagicMock()
        delegate.on_usage = AsyncMock()
        cost_tracker = MagicMock()
        callback = _UICallbackWithCost(delegate, cost_tracker, config)

        await callback.on_usage(input_tokens=100, output_tokens=50)

        cost_tracker.record_usage.assert_called_once()
        args = cost_tracker.record_usage.call_args
        assert args.args[1] == 100  # input_tokens
        assert args.args[2] == 50  # output_tokens
        delegate.on_usage.assert_called_once_with(100, 50)

    async def test_on_text_delta_delegates(self) -> None:
        """on_text_delta 委托给 delegate。"""
        config = _make_config()
        delegate = MagicMock()
        delegate.on_text_delta = AsyncMock()
        callback = _UICallbackWithCost(delegate, MagicMock(), config)

        await callback.on_text_delta("hello")

        delegate.on_text_delta.assert_called_once_with("hello")

    async def test_on_thinking_delta_delegates(self) -> None:
        """on_thinking_delta 委托给 delegate。"""
        config = _make_config()
        delegate = MagicMock()
        delegate.on_thinking_delta = AsyncMock()
        callback = _UICallbackWithCost(delegate, MagicMock(), config)

        await callback.on_thinking_delta("thinking")

        delegate.on_thinking_delta.assert_called_once_with("thinking")

    async def test_on_tool_call_delegates(self) -> None:
        """on_tool_call 委托给 delegate。"""
        config = _make_config()
        delegate = MagicMock()
        delegate.on_tool_call = AsyncMock()
        callback = _UICallbackWithCost(delegate, MagicMock(), config)

        await callback.on_tool_call("write_file", {"path": "test.txt"})

        delegate.on_tool_call.assert_called_once_with(
            "write_file", {"path": "test.txt"}
        )

    async def test_on_tool_result_delegates(self) -> None:
        """on_tool_result 委托给 delegate。"""
        config = _make_config()
        delegate = MagicMock()
        delegate.on_tool_result = AsyncMock()
        callback = _UICallbackWithCost(delegate, MagicMock(), config)

        await callback.on_tool_result("write_file", "done", True)

        delegate.on_tool_result.assert_called_once_with("write_file", "done", True)

    async def test_on_error_delegates(self) -> None:
        """on_error 委托给 delegate。"""
        config = _make_config()
        delegate = MagicMock()
        delegate.on_error = AsyncMock()
        callback = _UICallbackWithCost(delegate, MagicMock(), config)

        await callback.on_error("something went wrong")

        delegate.on_error.assert_called_once_with("something went wrong")

    async def test_on_turn_end_delegates(self) -> None:
        """on_turn_end 委托给 delegate。"""
        config = _make_config()
        delegate = MagicMock()
        delegate.on_turn_end = AsyncMock()
        callback = _UICallbackWithCost(delegate, MagicMock(), config)

        await callback.on_turn_end()

        delegate.on_turn_end.assert_called_once()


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
# TestSlashCommandsExtended
# ============================================================================


class TestSlashCommandsExtended:
    """扩展 slash 命令测试（/cost /debug /mcp /memory）。"""

    async def test_slash_cost(self, tmp_path: Path) -> None:
        """/cost 命令显示费用报告。"""
        config = _make_config(tmp_path)
        app = App(config)
        result = await app._handle_slash_command("/cost")
        assert result is False

    async def test_slash_debug_no_arg(self, tmp_path: Path) -> None:
        """/debug 无参数时显示当前状态。"""
        config = _make_config(tmp_path)
        app = App(config)
        result = await app._handle_slash_command("/debug")
        assert result is False

    async def test_slash_debug_on(self, tmp_path: Path) -> None:
        """/debug on 启用调试模式。"""
        config = _make_config(tmp_path)
        app = App(config)
        with patch("codepilot.app_commands.setup_logging") as mock_setup:
            result = await app._handle_slash_command("/debug on")
        assert result is False
        mock_setup.assert_called_once_with(verbose=True)

    async def test_slash_debug_off(self, tmp_path: Path) -> None:
        """/debug off 禁用调试模式。"""
        config = _make_config(tmp_path)
        app = App(config)
        with patch("codepilot.app_commands.setup_logging") as mock_setup:
            result = await app._handle_slash_command("/debug off")
        assert result is False
        mock_setup.assert_called_once_with(verbose=False)

    async def test_slash_debug_context(self, tmp_path: Path) -> None:
        """/debug context 显示上下文统计。"""
        config = _make_config(tmp_path)
        app = App(config)
        result = await app._handle_slash_command("/debug context")
        assert result is False

    async def test_slash_debug_tools(self, tmp_path: Path) -> None:
        """/debug tools 显示工具列表。"""
        config = _make_config(tmp_path)
        app = App(config)
        result = await app._handle_slash_command("/debug tools")
        assert result is False

    async def test_slash_mcp_no_manager(self, tmp_path: Path) -> None:
        """/mcp 未配置 MCP 服务器时显示提示。"""
        config = _make_config(tmp_path)
        app = App(config)
        assert app.mcp_manager is None
        result = await app._handle_slash_command("/mcp")
        assert result is False

    async def test_slash_mcp_with_manager(self, tmp_path: Path) -> None:
        """/mcp 配置 MCP 服务器时显示状态。"""
        config = _make_config(tmp_path)
        app = App(config)
        app.mcp_manager = MagicMock()
        app.mcp_manager.get_status = MagicMock(
            return_value={
                "servers": {
                    "server1": {"connected": True, "tools": 3},
                    "server2": {"connected": False, "tools": 0},
                }
            }
        )
        result = await app._handle_slash_command("/mcp")
        assert result is False

    async def test_slash_memory_no_manager(self, tmp_path: Path) -> None:
        """/memory 记忆系统未初始化时显示提示。"""
        config = _make_config(tmp_path)
        app = App(config)
        app.memory_manager = None
        result = await app._handle_slash_command("/memory")
        assert result is False

    async def test_slash_memory_add(self, tmp_path: Path) -> None:
        """/memory add 保存记忆。"""
        config = _make_config(tmp_path)
        app = App(config)
        app.memory_manager.save_project_memory = MagicMock()
        result = await app._handle_slash_command("/memory add 重要记忆内容")
        assert result is False
        app.memory_manager.save_project_memory.assert_called_once_with("重要记忆内容")

    async def test_slash_memory_add_empty(self, tmp_path: Path) -> None:
        """/memory add 无内容时显示提示。"""
        config = _make_config(tmp_path)
        app = App(config)
        app.memory_manager.save_project_memory = MagicMock()
        result = await app._handle_slash_command("/memory add   ")
        assert result is False
        app.memory_manager.save_project_memory.assert_not_called()

    async def test_slash_memory_clear(self, tmp_path: Path) -> None:
        """/memory clear 清除所有记忆。"""
        config = _make_config(tmp_path)
        app = App(config)
        app.memory_manager.clear_all_memories = MagicMock()
        result = await app._handle_slash_command("/memory clear")
        assert result is False
        app.memory_manager.clear_all_memories.assert_called_once()

    async def test_slash_memory_list(self, tmp_path: Path) -> None:
        """/memory 无子命令时列出所有记忆。"""
        config = _make_config(tmp_path)
        app = App(config)
        app.memory_manager.list_memories = MagicMock(
            return_value={
                "project": ["记忆1", "记忆2"],
                "global": [{"text": "全局记忆1"}],
            }
        )
        result = await app._handle_slash_command("/memory")
        assert result is False
        app.memory_manager.list_memories.assert_called_once()

    async def test_slash_memory_list_empty(self, tmp_path: Path) -> None:
        """/memory 无记忆时显示 (empty)。"""
        config = _make_config(tmp_path)
        app = App(config)
        app.memory_manager.list_memories = MagicMock(
            return_value={"project": [], "global": []}
        )
        result = await app._handle_slash_command("/memory")
        assert result is False


# ============================================================================
# TestApproveCommandEdgeCases
# ============================================================================


class TestApproveCommandEdgeCases:
    """/approve 命令边界情况测试。"""

    async def test_approve_cancel_with_keyboard_interrupt(self, tmp_path: Path) -> None:
        """/approve 确认时按 Ctrl+C 取消。"""
        config = _make_config(tmp_path)
        app = App(config)
        with (
            patch("builtins.input", side_effect=KeyboardInterrupt),
            patch("codepilot.audit.audit_logger.log_yolo_toggle") as mock_log,
        ):
            result = await app._handle_slash_command("/approve")
        assert result is False
        assert not app.approval.is_yolo_mode()
        mock_log.assert_not_called()

    async def test_approve_cancel_with_eof(self, tmp_path: Path) -> None:
        """/approve 确认时按 Ctrl+D (EOF) 取消。"""
        config = _make_config(tmp_path)
        app = App(config)
        with (
            patch("builtins.input", side_effect=EOFError),
            patch("codepilot.audit.audit_logger.log_yolo_toggle"),
        ):
            result = await app._handle_slash_command("/approve")
        assert result is False
        assert not app.approval.is_yolo_mode()

    async def test_approve_wrong_confirmation(self, tmp_path: Path) -> None:
        """/approve 确认文本不匹配时未开启 YOLO。"""
        config = _make_config(tmp_path)
        app = App(config)
        with (
            patch("builtins.input", return_value="wrong text"),
            patch("codepilot.audit.audit_logger.log_yolo_toggle") as mock_log,
        ):
            result = await app._handle_slash_command("/approve")
        assert result is False
        assert not app.approval.is_yolo_mode()
        mock_log.assert_not_called()

    async def test_approve_correct_confirmation_logs_audit(
        self, tmp_path: Path
    ) -> None:
        """/approve 确认文本正确时记录审计日志。"""
        config = _make_config(tmp_path)
        app = App(config)
        with (
            patch("builtins.input", return_value="I UNDERSTAND THE RISKS"),
            patch("codepilot.audit.audit_logger.log_yolo_toggle") as mock_log,
        ):
            result = await app._handle_slash_command("/approve")
        assert result is False
        assert app.approval.is_yolo_mode()
        mock_log.assert_called_once_with(enabled=True, trigger="/approve")


# ============================================================================
# TestBuildSystemPrompt
# ============================================================================


class TestBuildSystemPrompt:
    """_build_system_prompt 测试。"""

    def test_build_prompt_with_project_instructions(self, tmp_path: Path) -> None:
        """有项目指令时系统提示包含 Project Instructions 段。"""
        config = _make_config(tmp_path)
        app = App(config)
        app._project_instructions = "Always use type hints"
        prompt = app._build_system_prompt()
        assert "## Project Instructions" in prompt
        assert "Always use type hints" in prompt

    def test_build_prompt_without_project_instructions(self, tmp_path: Path) -> None:
        """无项目指令时系统提示不含 Project Instructions 段。"""
        config = _make_config(tmp_path)
        app = App(config)
        app._project_instructions = None
        prompt = app._build_system_prompt()
        assert "## Project Instructions" not in prompt

    def test_build_prompt_with_memories(self, tmp_path: Path) -> None:
        """有记忆时系统提示包含 Memories 段。"""
        config = _make_config(tmp_path)
        app = App(config)
        app._project_instructions = None
        app.memory_manager = MagicMock()
        app.memory_manager.get_all_memories_text = MagicMock(
            return_value="记住要写测试"
        )
        prompt = app._build_system_prompt()
        assert "## Memories" in prompt
        assert "记住要写测试" in prompt

    def test_build_prompt_without_memories(self, tmp_path: Path) -> None:
        """无记忆时系统提示不含 Memories 段。"""
        config = _make_config(tmp_path)
        app = App(config)
        app._project_instructions = None
        app.memory_manager = MagicMock()
        app.memory_manager.get_all_memories_text = MagicMock(return_value="")
        prompt = app._build_system_prompt()
        assert "## Memories" not in prompt

    def test_build_prompt_with_instructions_and_memories(self, tmp_path: Path) -> None:
        """同时有项目指令和记忆时系统提示包含两段。"""
        config = _make_config(tmp_path)
        app = App(config)
        app._project_instructions = "Use black formatter"
        app.memory_manager = MagicMock()
        app.memory_manager.get_all_memories_text = MagicMock(
            return_value="项目用 4 空格缩进"
        )
        prompt = app._build_system_prompt()
        assert "## Project Instructions" in prompt
        assert "## Memories" in prompt
        assert "Use black formatter" in prompt
        assert "项目用 4 空格缩进" in prompt

    def test_build_prompt_no_memory_manager(self, tmp_path: Path) -> None:
        """memory_manager 为 None 时不含 Memories 段。"""
        config = _make_config(tmp_path)
        app = App(config)
        app._project_instructions = None
        app.memory_manager = None
        prompt = app._build_system_prompt()
        assert "## Memories" not in prompt


# ============================================================================
# TestRecreateProviderAndLoop
# ============================================================================


class TestRecreateProviderAndLoop:
    """_recreate_provider_and_loop 测试。"""

    async def test_recreate_updates_provider(self, tmp_path: Path) -> None:
        """_recreate_provider_and_loop 更新 provider 引用。"""
        config = _make_config(tmp_path)
        app = App(config)
        original_provider = app.provider
        app._recreate_provider_and_loop()
        # provider 应被重新创建（不同实例）
        assert app.provider is not original_provider
        # agent_loop 也应被重新创建
        assert app.agent_loop is not None

    async def test_recreate_updates_compressor_provider(self, tmp_path: Path) -> None:
        """_recreate_provider_and_loop 更新 compressor 的 provider 引用。"""
        config = _make_config(tmp_path)
        app = App(config)
        app._recreate_provider_and_loop()
        if app.context_manager.compressor is not None:
            assert app.context_manager.compressor.provider is app.provider

    async def test_recreate_preserves_tool_registry(self, tmp_path: Path) -> None:
        """_recreate_provider_and_loop 保持 tool_registry 不变。"""
        config = _make_config(tmp_path)
        app = App(config)
        original_registry = app.tool_registry
        app._recreate_provider_and_loop()
        assert app.tool_registry is original_registry

    async def test_recreate_preserves_context_manager(self, tmp_path: Path) -> None:
        """_recreate_provider_and_loop 保持 context_manager 不变。"""
        config = _make_config(tmp_path)
        app = App(config)
        original_cm = app.context_manager
        app._recreate_provider_and_loop()
        assert app.context_manager is original_cm


# ============================================================================
# TestUndoToTurnEdgeCases
# ============================================================================


class TestUndoToTurnEdgeCases:
    """undo_to_turn 边界情况测试（补充 test_app.py）。"""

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
# TestMetricsServerStart
# ============================================================================


class TestMetricsServerStart:
    """metrics server 启动测试。"""

    def test_metrics_server_start_failure_handled(self, tmp_path: Path) -> None:
        """metrics server 启动失败时不影响 App 初始化。"""
        config = _make_config(tmp_path)
        with patch(
            "codepilot.app.start_metrics_server",
            side_effect=OSError("port in use"),
        ):
            # 不应抛异常
            app = App(config)
        assert app is not None

    def test_metrics_server_start_success(self, tmp_path: Path) -> None:
        """metrics server 启动成功时不影响 App 初始化。"""
        config = _make_config(tmp_path)
        with patch("codepilot.app.start_metrics_server") as mock_start:
            app = App(config)
        mock_start.assert_called_once()
        assert app is not None


# ============================================================================
# TestRunReplEdgeCases
# ============================================================================


class TestRunReplEdgeCases:
    """run_repl 边界情况测试。"""

    async def test_run_repl_empty_input_skipped(self, tmp_path: Path) -> None:
        """run_repl 空输入被跳过，继续循环。"""
        config = _make_config(tmp_path)
        app = App(config)
        # "\n" 表示空行（用户按回车），"" 表示 EOF
        inputs = iter(["\n", "   \n", ""])
        call_count = 0

        def _readline() -> str:
            nonlocal call_count
            call_count += 1
            try:
                return next(inputs)
            except StopIteration:
                return ""  # EOF

        with (
            patch("codepilot.app.show_banner"),
            patch("signal.signal"),
            patch("sys.stdin.isatty", return_value=False),
            patch("sys.stdin.readline", side_effect=_readline),
            patch("codepilot.telemetry.shutdown_telemetry"),
        ):
            await app.run_repl()

        # 空输入被跳过，最终 EOF 退出
        assert call_count >= 3

    async def test_run_repl_slash_command_processed(self, tmp_path: Path) -> None:
        """run_repl 处理 slash 命令后继续循环。"""
        config = _make_config(tmp_path)
        app = App(config)
        inputs = iter(["/help", ""])

        def _readline() -> str:
            return next(inputs)

        with (
            patch("codepilot.app.show_banner"),
            patch("signal.signal"),
            patch("sys.stdin.isatty", return_value=False),
            patch("sys.stdin.readline", side_effect=_readline),
            patch("codepilot.telemetry.shutdown_telemetry"),
        ):
            await app.run_repl()

        # 成功处理 /help 后 EOF 退出，无异常

    async def test_run_repl_quit_command_exits(self, tmp_path: Path) -> None:
        """run_repl 收到 /quit 后退出。"""
        config = _make_config(tmp_path)
        app = App(config)
        inputs = iter(["/quit"])

        def _readline() -> str:
            return next(inputs)

        with (
            patch("codepilot.app.show_banner"),
            patch("signal.signal"),
            patch("sys.stdin.isatty", return_value=False),
            patch("sys.stdin.readline", side_effect=_readline),
            patch("codepilot.telemetry.shutdown_telemetry"),
        ):
            await app.run_repl()

    async def test_run_repl_codepilot_error_handled(self, tmp_path: Path) -> None:
        """run_repl 中 agent_loop 抛 CodePilotError 时被捕获。"""
        config = _make_config(tmp_path)
        app = App(config)
        app.agent_loop.run = AsyncMock(side_effect=CodePilotError("test error"))
        app.display.on_error = AsyncMock()
        inputs = iter(["test prompt", ""])

        def _readline() -> str:
            return next(inputs)

        with (
            patch("codepilot.app.show_banner"),
            patch("signal.signal"),
            patch("sys.stdin.isatty", return_value=False),
            patch("sys.stdin.readline", side_effect=_readline),
            patch("codepilot.telemetry.shutdown_telemetry"),
        ):
            await app.run_repl()

        app.display.on_error.assert_called_once()

    async def test_run_repl_keyboard_interrupt_handled(self, tmp_path: Path) -> None:
        """run_repl 中 agent_loop 被 KeyboardInterrupt 中断时回到提示符。"""
        config = _make_config(tmp_path)
        app = App(config)
        app.agent_loop.run = AsyncMock(side_effect=KeyboardInterrupt())
        app.agent_loop.cancel = MagicMock()
        app.display.on_error = AsyncMock()
        inputs = iter(["prompt", ""])

        def _readline() -> str:
            return next(inputs)

        with (
            patch("codepilot.app.show_banner"),
            patch("signal.signal"),
            patch("sys.stdin.isatty", return_value=False),
            patch("sys.stdin.readline", side_effect=_readline),
            patch("codepilot.telemetry.shutdown_telemetry"),
        ):
            await app.run_repl()

        app.agent_loop.cancel.assert_called_once()


# ============================================================================
# TestRunReplMCPIntegration
# ============================================================================


class TestRunReplMCPIntegration:
    """run_repl 中 MCP 集成测试。"""

    async def test_mcp_connect_success_loads_tools(self, tmp_path: Path) -> None:
        """MCP 连接成功时加载工具到注册表。"""
        config = _make_config(tmp_path)
        config.mcp_servers = {"test": {"command": "echo"}}
        app = App(config)
        app.mcp_manager = MagicMock()
        app.mcp_manager.connect_all = AsyncMock(return_value={})
        app.mcp_manager.get_all_tools = MagicMock(
            return_value=[{"name": "mcp_tool_1", "description": "MCP tool"}]
        )
        app.mcp_manager.disconnect_all = AsyncMock()

        with (
            patch("codepilot.app.show_banner"),
            patch("signal.signal"),
            patch("sys.stdin.isatty", return_value=False),
            patch("sys.stdin.readline", return_value=""),
            patch("codepilot.telemetry.shutdown_telemetry"),
        ):
            await app.run_repl()

        # MCP 工具应被注册
        assert app.tool_registry.get("mcp_tool_1") is not None

    async def test_mcp_connect_failure_handled_gracefully(self, tmp_path: Path) -> None:
        """MCP 连接失败时不影响 run_repl。"""
        config = _make_config(tmp_path)
        config.mcp_servers = {"test": {"command": "echo"}}
        app = App(config)
        app.mcp_manager = MagicMock()
        app.mcp_manager.connect_all = AsyncMock(
            side_effect=RuntimeError("connection failed")
        )
        app.mcp_manager.disconnect_all = AsyncMock()

        with (
            patch("codepilot.app.show_banner"),
            patch("signal.signal"),
            patch("sys.stdin.isatty", return_value=False),
            patch("sys.stdin.readline", return_value=""),
            patch("codepilot.telemetry.shutdown_telemetry"),
        ):
            # 不应抛异常
            await app.run_repl()


# ============================================================================
# TestRollbackFileChanges
# ============================================================================


class TestRollbackFileChanges:
    """/rollback 文件变更撤销测试。"""

    async def test_rollback_with_file_changes(self, tmp_path: Path) -> None:
        """/rollback 撤销文件变更并显示撤销数量。"""
        config = _make_config(tmp_path)
        app = App(config)
        # 添加对话
        await app.context_manager.add_message("user", "问题1")
        await app.context_manager.add_message("assistant", "回答1")
        await app.context_manager.add_message("user", "问题2")
        await app.context_manager.add_message("assistant", "回答2")
        # 模拟第 2 轮的文件变更
        app.undo_tracker.mark_turn_start()
        file1 = tmp_path / "f1.txt"
        file1.write_text("new", encoding="utf-8")
        app.undo_tracker._stack.append((str(file1), None))
        app.undo_tracker.mark_turn_start()
        file2 = tmp_path / "f2.txt"
        file2.write_text("new2", encoding="utf-8")
        app.undo_tracker._stack.append((str(file2), None))

        result = await app._handle_slash_command("/rollback 1")

        assert result is False
        assert not file2.exists()
        assert file1.exists()

    async def test_rollback_with_failed_file_changes(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """/rollback 撤销文件变更失败时显示失败数。"""
        import builtins

        config = _make_config(tmp_path)
        app = App(config)
        await app.context_manager.add_message("user", "问题1")
        await app.context_manager.add_message("assistant", "回答1")
        await app.context_manager.add_message("user", "问题2")
        await app.context_manager.add_message("assistant", "回答2")
        app.undo_tracker.mark_turn_start()
        app.undo_tracker.mark_turn_start()
        file2 = tmp_path / "fail_file.txt"
        file2.write_text("content", encoding="utf-8")
        app.undo_tracker._stack.append((str(file2), "old"))

        original_open = builtins.open

        def _mock_open(*args: Any, **kwargs: Any) -> Any:
            if (
                len(args) > 0
                and isinstance(args[0], str)
                and "fail_file.txt" in args[0]
            ):
                raise OSError("permission denied")
            return original_open(*args, **kwargs)

        monkeypatch.setattr(builtins, "open", _mock_open)
        result = await app._handle_slash_command("/rollback 1")
        assert result is False
