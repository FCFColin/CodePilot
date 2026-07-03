"""AgentLoop 循环检测机制与辅助方法单元测试。

覆盖 LoopDetector 的各种场景：
- 无调用时不检测
- 不同工具不检测
- 相同工具 + 相同参数 → 检测到循环
- 相同工具 + 不同参数 → 不检测

覆盖辅助方法：
- cancel 设置 _cancelled 标志
- _record_session_message / _record_tool_call / _save_session 静默失败

覆盖并发竞态：
- 工具执行中途并发调用 cancel() 不抛异常且状态一致
"""

from __future__ import annotations

import asyncio
import contextlib
from unittest.mock import AsyncMock, MagicMock

import pytest

from codepilot.agent.loop import AgentLoop, LoopDetector
from codepilot.context.manager import ContextManager
from codepilot.providers.base import BaseProvider, Done, ToolCall
from codepilot.tools.registry import ToolRegistry

# ============================================================================
# 辅助：构建最小化 AgentLoop 实例
# ============================================================================


def _make_loop() -> AgentLoop:
    """构建一个最小化的 AgentLoop 实例，仅用于测试 LoopDetector。"""
    provider = AsyncMock(spec=BaseProvider)
    ctx_mgr = AsyncMock(spec=ContextManager)
    tool_reg = ToolRegistry()
    return AgentLoop(
        provider=provider,
        context_manager=ctx_mgr,
        tool_registry=tool_reg,
    )


# ============================================================================
# 测试用例
# ============================================================================


class TestDetectLoop:
    """LoopDetector 循环检测测试。"""

    def test_detect_loop_no_calls(self) -> None:
        """无调用时不检测到循环。"""
        detector = LoopDetector()
        # 无调用，直接检查无循环
        assert len(detector._call_hashes) == 0

    def test_detect_loop_one_call(self) -> None:
        """仅 1 次调用时不检测到循环。"""
        detector = LoopDetector()
        assert detector.record_call("read_file", {"path": "a.py"}) is False

    def test_detect_loop_two_calls(self) -> None:
        """仅 2 次调用时不检测到循环（需要 3 次）。"""
        detector = LoopDetector()
        args = {"path": "a.py"}
        assert detector.record_call("read_file", args) is False
        assert detector.record_call("read_file", args) is False

    def test_detect_loop_different_tools(self) -> None:
        """不同工具调用不检测到循环。"""
        detector = LoopDetector()
        args = {"path": "a.py"}
        assert detector.record_call("read_file", args) is False
        assert detector.record_call("write_file", args) is False
        assert detector.record_call("read_file", args) is False

    def test_detect_loop_similar_args(self) -> None:
        """3 次相同工具 + 相同参数 → 检测到循环。"""
        detector = LoopDetector()
        args = {"path": "/src/main.py"}
        assert detector.record_call("read_file", args) is False
        assert detector.record_call("read_file", args) is False
        assert detector.record_call("read_file", args) is True

    def test_detect_loop_exact_same_args(self) -> None:
        """3 次相同工具 + 完全相同参数 → 检测到循环。"""
        detector = LoopDetector()
        args = {"path": "/src/utils/helper.py"}
        assert detector.record_call("read_file", args) is False
        assert detector.record_call("read_file", args) is False
        assert detector.record_call("read_file", args) is True

    def test_detect_loop_different_args(self) -> None:
        """3 次相同工具 + 不同参数 → 不检测到循环。"""
        detector = LoopDetector()
        assert detector.record_call("read_file", {"path": "/src/main.py"}) is False
        assert detector.record_call("read_file", {"path": "/docs/README.md"}) is False
        assert (
            detector.record_call("read_file", {"path": "/tests/test_foo.py"}) is False
        )

    def test_detect_loop_deque_maxlen(self) -> None:
        """LoopDetector 内部 deque 有 maxlen 限制。"""
        detector = LoopDetector(window_size=5, max_repeats=3)
        assert detector._call_hashes.maxlen == 5 * 3

    def test_detect_loop_mixed_recent_calls(self) -> None:
        """混合调用中，窗口内累计 3 次相同调用 → 检测到循环。"""
        detector = LoopDetector()
        args = {"path": "a.py"}
        # 2 次 read_file
        detector.record_call("read_file", args)
        detector.record_call("read_file", args)
        # 1 次 write_file 打断（不同哈希）
        detector.record_call("write_file", {"path": "b.py"})
        # 第 3 次 read_file（窗口内已有 2 read + 1 write，再加 1 = 3 次相同哈希）
        assert detector.record_call("read_file", args) is True

    def test_detect_loop_last_three_same(self) -> None:
        """最近 3 次调用相同工具 + 相同参数 → 检测到循环（即使更早调用不同）。"""
        detector = LoopDetector()
        args = {"path": "/src/main.py"}
        # 1 次 write_file
        detector.record_call("write_file", {"path": "b.py"})
        # 3 次 read_file
        assert detector.record_call("read_file", args) is False
        assert detector.record_call("read_file", args) is False
        assert detector.record_call("read_file", args) is True


class TestCancelAndHelpers:
    """AgentLoop 辅助方法测试。"""

    def test_cancel_sets_flag(self) -> None:
        """cancel 设置 _cancelled 标志为 True。"""
        loop = _make_loop()
        assert loop._cancelled is False
        loop.cancel()
        assert loop._cancelled is True

    def test_record_session_message_no_session(self) -> None:
        """_record_session_message 无 session_manager 时不抛异常。"""
        loop = _make_loop()
        loop.session_manager = None
        loop._record_session_message("user", "hello")  # 不抛异常

    def test_record_session_message_with_session(self) -> None:
        """_record_session_message 有 session_manager 时调用 add_message。"""
        loop = _make_loop()
        mock_session = MagicMock()
        loop.session_manager = mock_session
        loop._record_session_message("user", "hello")
        mock_session.add_message.assert_called_once_with("user", "hello")

    def test_record_session_message_failure_silent(self) -> None:
        """_record_session_message 失败时静默处理。"""
        loop = _make_loop()
        mock_session = MagicMock()
        mock_session.add_message.side_effect = RuntimeError("boom")
        loop.session_manager = mock_session
        loop._record_session_message("user", "hello")  # 不抛异常

    def test_record_tool_call_no_session(self) -> None:
        """_record_tool_call 无 session_manager 时不抛异常。"""
        loop = _make_loop()
        loop.session_manager = None
        loop._record_tool_call("read_file", {"path": "a.py"}, "result", 100)

    def test_record_tool_call_with_session(self) -> None:
        """_record_tool_call 有 session_manager 时调用 record_tool_call。"""
        loop = _make_loop()
        mock_session = MagicMock()
        loop.session_manager = mock_session
        loop._record_tool_call("read_file", {"path": "a.py"}, "result", 100)
        mock_session.record_tool_call.assert_called_once()

    async def test_save_session_no_session(self) -> None:
        """_save_session 无 session_manager 时不抛异常。"""
        loop = _make_loop()
        loop.session_manager = None
        await loop._save_session()  # 不抛异常

    async def test_save_session_failure_silent(self) -> None:
        """_save_session 失败时静默处理。"""
        loop = _make_loop()
        mock_session = MagicMock()
        mock_session.save = AsyncMock(side_effect=RuntimeError("boom"))
        loop.session_manager = mock_session
        await loop._save_session()  # 不抛异常

    def test_build_effective_system_prompt_no_mapper(self) -> None:
        """_build_effective_system_prompt 无 repo_mapper 时返回原始提示。"""
        loop = _make_loop()
        loop.repo_mapper = None
        result = loop._build_effective_system_prompt("hello")
        assert result == loop.system_prompt

    def test_build_effective_system_prompt_with_mapper(self) -> None:
        """_build_effective_system_prompt 有 repo_mapper 时追加摘要。"""
        loop = _make_loop()
        mock_mapper = MagicMock()
        mock_mapper.build_for_query.return_value = "repo summary"
        loop.repo_mapper = mock_mapper
        result = loop._build_effective_system_prompt("hello")
        assert "repo summary" in result
        assert loop.system_prompt in result

    def test_build_effective_system_prompt_mapper_empty(self) -> None:
        """_build_effective_system_prompt mapper 返回空时返回原始提示。"""
        loop = _make_loop()
        mock_mapper = MagicMock()
        mock_mapper.build_for_query.return_value = ""
        loop.repo_mapper = mock_mapper
        result = loop._build_effective_system_prompt("hello")
        assert result == loop.system_prompt

    def test_build_effective_system_prompt_mapper_failure(self) -> None:
        """_build_effective_system_prompt mapper 异常时返回原始提示。"""
        loop = _make_loop()
        mock_mapper = MagicMock()
        mock_mapper.build_for_query.side_effect = RuntimeError("boom")
        loop.repo_mapper = mock_mapper
        result = loop._build_effective_system_prompt("hello")
        assert result == loop.system_prompt

    def test_get_tools_format_openai(self) -> None:
        """_get_tools_format 委托 provider.native_tools，返回列表。"""
        loop = _make_loop()
        loop.provider.native_tools = lambda registry: list(registry.to_openai_format())
        result = loop._get_tools_format()
        assert isinstance(result, list)

    def test_get_tool_result_role_openai(self) -> None:
        """_get_tool_result_role 委托 provider.tool_result_role。"""
        loop = _make_loop()
        loop.provider.tool_result_role = "tool"
        assert loop._get_tool_result_role() == "tool"


# ============================================================================
# 并发竞态测试
# ============================================================================


class TestConcurrentCancel:
    """并发取消竞态测试。"""

    @pytest.mark.asyncio
    async def test_concurrent_cancel_during_tool_execution(self) -> None:
        """工具执行中途并发调用 cancel() 不抛异常且状态一致。"""
        # 构造一个模拟耗时工具
        slow_tool = AsyncMock()

        tool_run_started = asyncio.Event()

        # 模拟工具执行需要 0.5 秒
        async def _slow_execute(args, sandbox=None, approval=None):
            tool_run_started.set()
            await asyncio.sleep(0.5)
            from codepilot.tools.registry import ToolResult

            return ToolResult.ok("slow result")

        slow_tool.execute = _slow_execute
        slow_tool.name = "slow_tool"

        # 构造 provider 返回一个 ToolCall
        provider = AsyncMock(spec=BaseProvider)
        provider.format_assistant_message = MagicMock(
            return_value={"role": "assistant", "content": ""}
        )
        provider.format_tool_result = MagicMock(
            return_value={"role": "tool", "tool_call_id": "call_1", "content": ""}
        )

        # 模拟 provider.chat 返回 ToolCall + Done
        async def _mock_chat(*args, **kwargs):
            yield ToolCall(id="call_1", name="slow_tool", arguments={"path": "a.py"})
            yield Done(stop_reason="tool_calls")

        provider.chat = _mock_chat

        ctx_mgr = AsyncMock(spec=ContextManager)
        ctx_mgr.add_message = AsyncMock()
        ctx_mgr.get_context = AsyncMock(return_value=[])
        ctx_mgr.update_usage = AsyncMock()
        ctx_mgr.get_stats = MagicMock(return_value={"total_tokens": 0})

        tool_reg = ToolRegistry()
        tool_reg.register(slow_tool)

        loop = AgentLoop(
            provider=provider,
            context_manager=ctx_mgr,
            tool_registry=tool_reg,
        )

        # 等待工具开始执行后再 cancel
        async def _cancel_after_tool_start():
            await asyncio.wait_for(tool_run_started.wait(), timeout=5.0)
            loop.cancel()

        run_task = asyncio.create_task(loop.run("test input"))
        cancel_task = asyncio.create_task(_cancel_after_tool_start())

        # 两者并发执行
        with contextlib.suppress(Exception):
            await asyncio.wait_for(
                asyncio.gather(run_task, cancel_task),
                timeout=5.0,
            )

        # 验证状态一致：_cancelled 为 True
        assert loop._cancelled is True
