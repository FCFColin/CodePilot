"""REPL 循环相关单元测试。

覆盖：run_single、run_repl 边界情况、退出清理、_UICallbackWithCost、
_build_system_prompt、MCP 集成。
使用 mock 隔离 provider 网络调用，tmp_path 隔离文件系统。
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
    _UICallbackWithCost,
)
from codepilot.app_factory import build_system_prompt
from codepilot_foundation.exceptions import CodePilotError


# ============================================================================
# 辅助函数
# ============================================================================


@pytest.fixture(autouse=True)
def _autouse_clear_codepilot_env(monkeypatch: pytest.MonkeyPatch) -> None:
    """自动清除所有 CODEPILOT_ 前缀的环境变量，避免测试间污染。"""
    for key in list(os.environ.keys()):
        if key.startswith("CODEPILOT_"):
            monkeypatch.delenv(key, raising=False)


# ============================================================================
# TestRunSingle
# ============================================================================


class TestRunSingle:
    """run_single 执行测试。"""

    async def test_run_single_normal(self, tmp_path: Path) -> None:
        """run_single 正常执行 agent_loop.run。"""
        config = _make_config(tmp_path)
        app = App(config)
        app.agent_loop.run = AsyncMock()
        await app.run_single("test prompt")
        app.agent_loop.run.assert_called_once_with("test prompt")

    async def test_run_single_keyboard_interrupt(self, tmp_path: Path) -> None:
        """run_single 捕获 KeyboardInterrupt 并调用 cancel。"""
        config = _make_config(tmp_path)
        app = App(config)
        app.agent_loop.run = AsyncMock(side_effect=KeyboardInterrupt())
        app.agent_loop.cancel = MagicMock()
        await app.run_single("test prompt")
        app.agent_loop.cancel.assert_called_once()

    async def test_run_single_codepilot_error(self, tmp_path: Path) -> None:
        """run_single 捕获 CodePilotError 并通过 display.on_error 输出。"""
        config = _make_config(tmp_path)
        app = App(config)
        app.agent_loop.run = AsyncMock(side_effect=CodePilotError("test error"))
        app.display.on_error = AsyncMock()
        await app.run_single("test prompt")
        app.display.on_error.assert_called_once()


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
            patch("codepilot._repl.show_banner"),
            patch("signal.signal"),
            patch("sys.stdin.isatty", return_value=False),
            patch("sys.stdin.readline", side_effect=_readline),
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
            patch("codepilot._repl.show_banner"),
            patch("signal.signal"),
            patch("sys.stdin.isatty", return_value=False),
            patch("sys.stdin.readline", side_effect=_readline),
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
            patch("codepilot._repl.show_banner"),
            patch("signal.signal"),
            patch("sys.stdin.isatty", return_value=False),
            patch("sys.stdin.readline", side_effect=_readline),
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
            patch("codepilot._repl.show_banner"),
            patch("signal.signal"),
            patch("sys.stdin.isatty", return_value=False),
            patch("sys.stdin.readline", side_effect=_readline),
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
            patch("codepilot._repl.show_banner"),
            patch("signal.signal"),
            patch("sys.stdin.isatty", return_value=False),
            patch("sys.stdin.readline", side_effect=_readline),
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
            patch("codepilot._repl.show_banner"),
            patch("signal.signal"),
            patch("sys.stdin.isatty", return_value=False),
            patch("sys.stdin.readline", return_value=""),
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
            patch("codepilot._repl.show_banner"),
            patch("signal.signal"),
            patch("sys.stdin.isatty", return_value=False),
            patch("sys.stdin.readline", return_value=""),
        ):
            # 不应抛异常
            await app.run_repl()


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
            patch("codepilot._repl.show_banner"),
            patch("signal.signal"),
            patch("sys.stdin.isatty", return_value=False),
            patch("sys.stdin.readline", return_value=""),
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
            patch("codepilot._repl.show_banner"),
            patch("signal.signal"),
            patch("sys.stdin.isatty", return_value=False),
            patch("sys.stdin.readline", return_value=""),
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
            patch("codepilot._repl.show_banner"),
            patch("signal.signal"),
            patch("sys.stdin.isatty", return_value=False),
            patch("sys.stdin.readline", return_value=""),
        ):
            # 不应抛异常
            await app.run_repl()

        # 即使 mcp disconnect 失败，清理流程仍尝试断开连接
        app.mcp_manager.disconnect_all.assert_called_once()

    async def test_session_save_failure_handled_gracefully(
        self, tmp_path: Path
    ) -> None:
        """session save 失败时不影响其他清理。"""
        config = _make_config(tmp_path)
        app = App(config)
        app.session_manager.save = AsyncMock(side_effect=OSError("disk full"))

        with (
            patch("codepilot._repl.show_banner"),
            patch("signal.signal"),
            patch("sys.stdin.isatty", return_value=False),
            patch("sys.stdin.readline", return_value=""),
        ):
            # 不应抛异常
            await app.run_repl()

        app.session_manager.save.assert_called_once()

    async def test_no_mcp_manager_skip_disconnect(self, tmp_path: Path) -> None:
        """mcp_manager 为 None 时跳过 disconnect。"""
        config = _make_config(tmp_path)
        app = App(config)
        assert app.mcp_manager is None

        with (
            patch("codepilot._repl.show_banner"),
            patch("signal.signal"),
            patch("sys.stdin.isatty", return_value=False),
            patch("sys.stdin.readline", return_value=""),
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
# TestBuildSystemPrompt
# ============================================================================


class TestBuildSystemPrompt:
    """_build_system_prompt 测试。"""

    def test_build_prompt_with_project_instructions(self, tmp_path: Path) -> None:
        """有项目指令时系统提示包含 Project Instructions 段。"""
        config = _make_config(tmp_path)
        app = App(config)
        prompt = build_system_prompt(
            "Always use type hints", app.memory_manager
        )
        assert "## Project Instructions" in prompt
        assert "Always use type hints" in prompt

    def test_build_prompt_without_project_instructions(self, tmp_path: Path) -> None:
        """无项目指令时系统提示不含 Project Instructions 段。"""
        config = _make_config(tmp_path)
        app = App(config)
        prompt = build_system_prompt("", app.memory_manager)
        assert "## Project Instructions" not in prompt

    def test_build_prompt_with_memories(self, tmp_path: Path) -> None:
        """有记忆时系统提示包含 Memories 段。"""
        config = _make_config(tmp_path)
        app = App(config)
        app.memory_manager = MagicMock()
        app.memory_manager.get_all_memories_text = MagicMock(
            return_value="记住要写测试"
        )
        prompt = build_system_prompt("", app.memory_manager)
        assert "## Memories" in prompt
        assert "记住要写测试" in prompt

    def test_build_prompt_without_memories(self, tmp_path: Path) -> None:
        """无记忆时系统提示不含 Memories 段。"""
        config = _make_config(tmp_path)
        app = App(config)
        app.memory_manager = MagicMock()
        app.memory_manager.get_all_memories_text = MagicMock(return_value="")
        prompt = build_system_prompt("", app.memory_manager)
        assert "## Memories" not in prompt
        prompt = build_system_prompt("", app.memory_manager)
        assert "## Memories" not in prompt

    def test_build_prompt_with_instructions_and_memories(self, tmp_path: Path) -> None:
        """同时有项目指令和记忆时系统提示包含两段。"""
        config = _make_config(tmp_path)
        app = App(config)
        app.memory_manager = MagicMock()
        app.memory_manager.get_all_memories_text = MagicMock(
            return_value="项目用 4 空格缩进"
        )
        prompt = build_system_prompt("Use black formatter", app.memory_manager)
        assert "## Project Instructions" in prompt
        assert "## Memories" in prompt
        assert "Use black formatter" in prompt
        assert "项目用 4 空格缩进" in prompt

    def test_build_prompt_no_memory_manager(self, tmp_path: Path) -> None:
        """memory_manager 为 None 时不含 Memories 段。"""
        config = _make_config(tmp_path)
        app = App(config)
        app.memory_manager = None
        prompt = build_system_prompt("", app.memory_manager)
        assert "## Memories" not in prompt
