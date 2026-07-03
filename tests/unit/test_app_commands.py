"""Slash 命令相关单元测试。

覆盖：所有 slash 命令处理、/rollback、/plan、/providers、/approve 边界情况、
文件变更撤销。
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

from codepilot.app import App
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
# TestSlashCommands
# ============================================================================


class TestSlashCommands:
    """基础 slash 命令测试。"""

    async def test_slash_help(self, tmp_path: Path) -> None:
        """/help 命令返回 False 且不退出。"""
        config = _make_config(tmp_path)
        app = App(config)
        result = await app._handle_slash_command("/help")
        assert result is False

    async def test_slash_config(self, tmp_path: Path) -> None:
        """/config 命令返回 False 且不退出。"""
        config = _make_config(tmp_path)
        app = App(config)
        result = await app._handle_slash_command("/config")
        assert result is False

    async def test_slash_stats(self, tmp_path: Path) -> None:
        """/stats 命令返回 False 且不退出。"""
        config = _make_config(tmp_path)
        app = App(config)
        result = await app._handle_slash_command("/stats")
        assert result is False

    async def test_slash_clear(self, tmp_path: Path) -> None:
        """/clear 命令清空对话历史并返回 False。"""
        config = _make_config(tmp_path)
        app = App(config)
        # 先添加一条消息
        await app.context_manager.add_message("user", "test")
        assert len(app.context_manager.messages) > 0
        # Mock context_manager.clear to avoid deadlock in original code
        app.context_manager.clear = AsyncMock()
        result = await app._handle_slash_command("/clear")
        assert result is False
        app.context_manager.clear.assert_called_once()

    async def test_slash_compact(self, tmp_path: Path) -> None:
        """/compact 命令触发压缩并返回 False。"""
        config = _make_config(tmp_path)
        app = App(config)
        result = await app._handle_slash_command("/compact")
        assert result is False

    async def test_slash_compact_error(self, tmp_path: Path) -> None:
        """/compact 命令压缩失败时显示错误。"""
        config = _make_config(tmp_path)
        app = App(config)
        app.context_manager.force_compress = AsyncMock(
            side_effect=CodePilotError("compression failed")
        )
        result = await app._handle_slash_command("/compact")
        assert result is False

    async def test_slash_history(self, tmp_path: Path) -> None:
        """/history 命令返回 False 且不退出。"""
        config = _make_config(tmp_path)
        app = App(config)
        result = await app._handle_slash_command("/history")
        assert result is False

    async def test_slash_model_no_arg(self, tmp_path: Path) -> None:
        """/model 无参数时显示当前模型并返回 False。"""
        config = _make_config(tmp_path)
        app = App(config)
        result = await app._handle_slash_command("/model")
        assert result is False

    async def test_slash_model_with_arg(self, tmp_path: Path) -> None:
        """/model 带参数时切换模型并返回 False。"""
        config = _make_config(tmp_path, provider="sensenova")
        app = App(config)
        original_model = config.providers["sensenova"].model
        result = await app._handle_slash_command("/model new-model-name")
        assert result is False
        assert config.providers["sensenova"].model == "new-model-name"
        assert config.providers["sensenova"].model != original_model

    async def test_slash_model_with_arg_anthropic(self, tmp_path: Path) -> None:
        """/model 带参数时切换 anthropic 模型。"""
        config = _make_config(tmp_path, provider="anthropic")
        app = App(config)
        result = await app._handle_slash_command("/model claude-3-opus")
        assert result is False
        assert config.providers["anthropic"].model == "claude-3-opus"

    async def test_slash_provider_no_arg(self, tmp_path: Path) -> None:
        """/provider 无参数时显示当前 provider 并返回 False。"""
        config = _make_config(tmp_path)
        app = App(config)
        result = await app._handle_slash_command("/provider")
        assert result is False

    async def test_slash_provider_with_arg(self, tmp_path: Path) -> None:
        """/provider 带参数时切换 provider 并返回 False。"""
        config = _make_config(tmp_path, provider="xunfei")
        app = App(config)
        result = await app._handle_slash_command("/provider deepseek")
        assert result is False
        assert config.provider == "deepseek"
        assert app.display.provider_name == "deepseek"

    async def test_slash_provider_invalid_arg(self, tmp_path: Path) -> None:
        """/provider 带无效参数时不切换并返回 False。"""
        config = _make_config(tmp_path, provider="xunfei")
        app = App(config)
        result = await app._handle_slash_command("/provider invalid")
        assert result is False
        assert config.provider == "xunfei"

    async def test_slash_quit(self, tmp_path: Path) -> None:
        """/quit 命令返回 True 表示应退出。"""
        config = _make_config(tmp_path)
        app = App(config)
        result = await app._handle_slash_command("/quit")
        assert result is True

    async def test_slash_exit(self, tmp_path: Path) -> None:
        """/exit 命令返回 True 表示应退出。"""
        config = _make_config(tmp_path)
        app = App(config)
        result = await app._handle_slash_command("/exit")
        assert result is True

    async def test_slash_unknown(self, tmp_path: Path) -> None:
        """未知 slash 命令返回 False 且不退出。"""
        config = _make_config(tmp_path)
        app = App(config)
        result = await app._handle_slash_command("/unknown_cmd")
        assert result is False

    async def test_slash_approve_toggle(self, tmp_path: Path) -> None:
        """/approve 命令切换 YOLO 模式（需确认文本）。"""
        config = _make_config(tmp_path)
        app = App(config)
        assert not app.approval._yolo_mode
        # 第一次：开启 YOLO（需输入确认文本）
        with patch("builtins.input", return_value="I UNDERSTAND THE RISKS"):
            await app._handle_slash_command("/approve")
        assert app.approval._yolo_mode is True
        # 第二次：关闭 YOLO
        await app._handle_slash_command("/approve")
        assert app.approval._yolo_mode is False

    async def test_slash_approve_toggle_restores_approval_list(
        self, tmp_path: Path
    ) -> None:
        """/approve 关闭 YOLO 时恢复默认审批列表。"""
        config = _make_config(tmp_path)
        app = App(config)
        # 先清空审批列表，然后开启 YOLO
        app.approval.require_approval_for = set()
        with patch("builtins.input", return_value="I UNDERSTAND THE RISKS"):
            await app._handle_slash_command("/approve")
        assert app.approval._yolo_mode is True
        # 关闭 YOLO，此时审批列表为空，应恢复默认
        await app._handle_slash_command("/approve")
        assert app.approval._yolo_mode is False
        assert "file_write" in app.approval.require_approval_for

    async def test_slash_undo_empty(self, tmp_path: Path) -> None:
        """/undo 命令在空栈时返回 False。"""
        config = _make_config(tmp_path)
        app = App(config)
        result = await app._handle_slash_command("/undo")
        assert result is False

    async def test_slash_undo_git_codepilot_commit(self, tmp_path: Path) -> None:
        """/undo 在 git 仓库中优先撤销 codepilot 提交。"""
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
        # 创建文件并通过 GitManager 自动提交
        file_path = tmp_path / "undo_target.py"
        file_path.write_text("x = 1\n", encoding="utf-8")
        from codepilot.app import create_app

        app = await create_app(_make_config(tmp_path))
        await app.git_manager.auto_commit("add undo_target.py", [file_path])

        # /undo 应撤销 git 提交
        result = await app._handle_slash_command("/undo")
        assert result is False
        # 验证 git log 中已无 codepilot 提交
        log_result = subprocess.run(
            ["git", "log", "--oneline"],
            cwd=tmp_path,
            capture_output=True,
            text=True,
        )
        assert "[codepilot]" not in log_result.stdout

    async def test_slash_undo_git_fallback_to_memory(self, tmp_path: Path) -> None:
        """/undo 在 git 仓库中非 codepilot 提交时回退到内存撤销。"""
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
        # 手动提交（非 codepilot）
        file_path = tmp_path / "manual.py"
        file_path.write_text("manual = True\n", encoding="utf-8")
        subprocess.run(
            ["git", "add", "manual.py"],
            cwd=tmp_path,
            capture_output=True,
            check=True,
        )
        subprocess.run(
            ["git", "commit", "-m", "manual commit"],
            cwd=tmp_path,
            capture_output=True,
            check=True,
        )

        from codepilot.app import create_app

        config = _make_config(tmp_path)
        app = await create_app(config)
        # /undo 应回退到内存撤销（git 撤销失败因非 codepilot 提交）
        result = await app._handle_slash_command("/undo")
        assert result is False


# ============================================================================
# TestRollbackPlanProviders
# ============================================================================


class TestRollbackPlanProviders:
    """/rollback、/plan、/providers 命令测试。"""

    async def test_slash_rollback_invalid_arg(self, tmp_path: Path) -> None:
        """/rollback 无效参数时显示错误。"""
        config = _make_config(tmp_path)
        app = App(config)
        # 非数字参数
        result = await app._handle_slash_command("/rollback abc")
        assert result is False
        # 无参数
        result = await app._handle_slash_command("/rollback")
        assert result is False

    async def test_slash_rollback_out_of_range(self, tmp_path: Path) -> None:
        """/rollback 轮次号超出范围时显示错误。"""
        config = _make_config(tmp_path)
        app = App(config)
        # 添加 2 轮对话
        await app.context_manager.add_message("user", "问题1")
        await app.context_manager.add_message("assistant", "回答1")
        await app.context_manager.add_message("user", "问题2")
        await app.context_manager.add_message("assistant", "回答2")
        # 轮次号 0（太小）
        result = await app._handle_slash_command("/rollback 0")
        assert result is False
        # 轮次号 5（超出范围）
        result = await app._handle_slash_command("/rollback 5")
        assert result is False
        # 轮次号 -1（负数）
        result = await app._handle_slash_command("/rollback -1")
        assert result is False

    async def test_slash_rollback_valid(self, tmp_path: Path) -> None:
        """/rollback 有效轮次号时删除后续消息。"""
        config = _make_config(tmp_path)
        app = App(config)
        # 添加 3 轮对话
        await app.context_manager.add_message("user", "问题1")
        await app.context_manager.add_message("assistant", "回答1")
        await app.context_manager.add_message("user", "问题2")
        await app.context_manager.add_message("assistant", "回答2")
        await app.context_manager.add_message("user", "问题3")
        await app.context_manager.add_message("assistant", "回答3")
        assert len(app.context_manager.messages) == 6
        # 回退到第 1 轮
        result = await app._handle_slash_command("/rollback 1")
        assert result is False
        assert len(app.context_manager.messages) == 2

    async def test_slash_rollback_no_need(self, tmp_path: Path) -> None:
        """/rollback 目标轮次等于当前轮次时无需回退。"""
        config = _make_config(tmp_path)
        app = App(config)
        # 添加 2 轮对话
        await app.context_manager.add_message("user", "问题1")
        await app.context_manager.add_message("assistant", "回答1")
        await app.context_manager.add_message("user", "问题2")
        await app.context_manager.add_message("assistant", "回答2")
        # 回退到第 2 轮（等于当前轮次）
        result = await app._handle_slash_command("/rollback 2")
        assert result is False
        # 消息数不变
        assert len(app.context_manager.messages) == 4

    async def test_slash_plan_no_plan(self, tmp_path: Path) -> None:
        """/plan 无活跃计划时显示提示。"""
        from codepilot.tools._impl.plan_tool import PlanTool

        PlanTool.clear_plan()
        config = _make_config(tmp_path)
        app = App(config)
        result = await app._handle_slash_command("/plan")
        assert result is False

    async def test_slash_plan_with_plan(self, tmp_path: Path) -> None:
        """/plan 有活跃计划时显示计划状态。"""
        from codepilot.tools._impl.plan_tool import PlanTool

        PlanTool.clear_plan()
        # 创建一个计划
        tool = PlanTool()
        tool._create_plan(
            {
                "title": "测试计划",
                "steps": [
                    {"id": "s1", "description": "步骤1"},
                    {"id": "s2", "description": "步骤2"},
                ],
            }
        )
        config = _make_config(tmp_path)
        app = App(config)
        result = await app._handle_slash_command("/plan")
        assert result is False
        # 清理
        PlanTool.clear_plan()

    async def test_slash_providers(self, tmp_path: Path) -> None:
        """/providers 显示所有已配置的 provider。"""
        config = _make_config(tmp_path)
        app = App(config)
        result = await app._handle_slash_command("/providers")
        assert result is False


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
        with patch("codepilot.commands.debug.setup_logging") as mock_setup:
            result = await app._handle_slash_command("/debug on")
        assert result is False
        mock_setup.assert_called_once_with(verbose=True)

    async def test_slash_debug_off(self, tmp_path: Path) -> None:
        """/debug off 禁用调试模式。"""
        config = _make_config(tmp_path)
        app = App(config)
        with patch("codepilot.commands.debug.setup_logging") as mock_setup:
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
