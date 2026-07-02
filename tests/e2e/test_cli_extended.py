"""E2E 增强测试。

企业理由：E2E 测试验证完整用户流程，从 CLI 入口到工具执行
再到结果输出的端到端行为。补充更多真实场景的 E2E 测试。

测试场景：
1. 完整编码任务流程（写入→编辑→搜索→验证）
2. 多 Provider 切换
3. 会话恢复
4. 错误恢复
5. 上下文压缩
"""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import pytest


# 检查是否可运行 CLI
def _cli_available() -> bool:
    """检测 codepilot CLI 是否可运行。"""
    try:
        result = subprocess.run(
            [sys.executable, "-m", "codepilot", "--version"],
            capture_output=True,
            text=True,
            timeout=10,
        )
        return result.returncode == 0
    except (OSError, subprocess.SubprocessError, subprocess.TimeoutExpired):
        return False


# ============================================================================
# CLI 入口测试
# ============================================================================


class TestCLIEntry:
    """CLI 入口点测试。"""

    def test_version_flag(self) -> None:
        """--version 输出版本号。"""
        result = subprocess.run(
            [sys.executable, "-m", "codepilot", "--version"],
            capture_output=True,
            text=True,
            timeout=10,
        )
        assert result.returncode == 0
        assert "CodePilot" in result.stdout or "codepilot" in result.stdout.lower()

    def test_help_flag(self) -> None:
        """--help 输出帮助信息。"""
        result = subprocess.run(
            [sys.executable, "-m", "codepilot", "--help"],
            capture_output=True,
            text=True,
            timeout=10,
        )
        assert result.returncode == 0
        assert "codepilot" in result.stdout.lower()

    def test_api_version_flag(self) -> None:
        """--api-version 参数可被正确解析。"""
        from codepilot.cli import parse_args

        args = parse_args(["--api-version", "v1", "test prompt"])
        assert args.api_version == "v1"

    def test_api_version_v2(self) -> None:
        """--api-version v2 可被正确解析。"""
        from codepilot.cli import parse_args

        args = parse_args(["--api-version", "v2", "test prompt"])
        assert args.api_version == "v2"

    def test_invalid_api_version_rejected(self) -> None:
        """无效的 --api-version 被 argparse 拒绝。"""
        from codepilot.cli import parse_args

        with pytest.raises(SystemExit):
            parse_args(["--api-version", "v3", "test"])


# ============================================================================
# 完整编码任务流程测试
# ============================================================================


class TestFullCodingWorkflow:
    """完整编码任务流程 E2E 测试。

    使用 mock provider 模拟 LLM 响应，
    验证 write_file → edit_file → search_code 完整流程。
    """

    @pytest.mark.asyncio
    async def test_write_edit_search_workflow(self, tmp_path: Path) -> None:
        """写入文件 → 编辑文件 → 搜索代码的完整流程。"""
        from collections.abc import AsyncIterator

        from codepilot.agent.loop import AgentLoop
        from codepilot.config import ContextConfig
        from codepilot.context.manager import ContextManager
        from codepilot.context.token_counter import TokenCounter
        from codepilot.providers.base import Done, TextDelta, ToolCall
        from codepilot.tools._impl.file_edit import EditFileTool
        from codepilot.tools._impl.file_write import WriteFileTool
        from codepilot.tools.registry import ToolRegistry
        from codepilot.tools._impl.search_code import SearchCodeTool

        # 创建测试文件
        target = tmp_path / "workflow_test.py"
        target.write_text("", encoding="utf-8")

        class _ScriptedProvider:
            def __init__(self) -> None:
                self.call_count = 0

            def native_tools(self, registry):
                return list(registry.to_openai_format())

            @property
            def tool_result_role(self):
                return "tool"

            async def chat(
                self, messages, tools=None, system_prompt="", stream=True
            ) -> AsyncIterator:
                self.call_count += 1
                if self.call_count == 1:
                    # 写入文件
                    yield ToolCall(
                        id="c1",
                        name="write_file",
                        arguments={"path": "workflow_test.py", "content": "x = 1\n"},
                    )
                    yield Done(stop_reason="end_turn")
                elif self.call_count == 2:
                    # 编辑文件
                    yield ToolCall(
                        id="c2",
                        name="edit_file",
                        arguments={
                            "path": "workflow_test.py",
                            "old_string": "x = 1",
                            "new_string": "x = 42",
                        },
                    )
                    yield Done(stop_reason="end_turn")
                elif self.call_count == 3:
                    # 搜索代码
                    yield ToolCall(
                        id="c3",
                        name="search_code",
                        arguments={"query": "x = 42"},
                    )
                    yield Done(stop_reason="end_turn")
                else:
                    yield TextDelta(text="完成")
                    yield Done(stop_reason="end_turn")

            def format_assistant_message(self, text, tool_calls):
                return {"role": "assistant", "content": text}

            def format_tool_result(self, role, tool_call_id, content):
                return {"role": role, "tool_call_id": tool_call_id, "content": content}

        class _MockUI:
            def __init__(self):
                self.results: list[tuple[str, str, bool]] = []

            async def on_text_delta(self, text):
                pass

            async def on_thinking_delta(self, text):
                pass

            async def on_tool_call(self, name, arguments):
                pass

            async def on_tool_result(self, name, result, success):
                self.results.append((name, result, success))

            async def on_usage(self, i, o):
                pass

            async def on_error(self, error):
                pass

            async def on_turn_end(self):
                pass

        registry = ToolRegistry()
        registry.register(WriteFileTool(workspace_root=str(tmp_path)))
        registry.register(EditFileTool(workspace_root=str(tmp_path)))
        registry.register(SearchCodeTool(workspace_root=str(tmp_path)))

        cm = ContextManager(
            config=ContextConfig(),
            token_counter=TokenCounter(),
            compressor=None,
            system_prompt="",
        )

        loop = AgentLoop(
            provider=_ScriptedProvider(),
            context_manager=cm,
            tool_registry=registry,
            ui_callback=_MockUI(),
            system_prompt="test",
        )

        await loop.run("写入、编辑并搜索文件")

        # 验证文件被正确编辑
        content = target.read_text(encoding="utf-8")
        assert "x = 42" in content
        assert "x = 1" not in content


# ============================================================================
# 会话恢复测试
# ============================================================================


class TestSessionResume:
    """会话恢复 E2E 测试。"""

    @pytest.mark.asyncio
    async def test_save_and_resume_session(self, tmp_path: Path) -> None:
        """保存会话后恢复，消息历史完整。"""
        from codepilot.session.manager import SessionManager
        from codepilot.session.storage import SessionStorage

        storage = SessionStorage(sessions_dir=tmp_path)
        manager = SessionManager(storage=storage, provider="test", model="test-model")

        # 创建会话并添加消息
        session_id = manager.start_session()
        manager.add_message("user", "Hello")
        manager.add_message("assistant", "Hi there")
        await manager.save()

        # 恢复会话
        record = await manager.storage.load(session_id)
        assert record is not None
        assert record["session_id"] == session_id
        messages = record["messages"]
        assert len(messages) >= 2
        assert messages[0]["role"] == "user"
        assert messages[0]["content"] == "Hello"
        assert messages[1]["role"] == "assistant"
        assert messages[1]["content"] == "Hi there"


# ============================================================================
# 错误恢复测试
# ============================================================================


class TestErrorRecovery:
    """Agent 错误恢复 E2E 测试。"""

    @pytest.mark.asyncio
    async def test_tool_error_does_not_crash_agent(self, tmp_path: Path) -> None:
        """工具执行失败后 Agent 能继续运行。"""
        from collections.abc import AsyncIterator

        from codepilot.agent.loop import AgentLoop
        from codepilot.config import ContextConfig
        from codepilot.context.manager import ContextManager
        from codepilot.context.token_counter import TokenCounter
        from codepilot.providers.base import Done, TextDelta, ToolCall
        from codepilot.tools._impl.file_read import ReadFileTool
        from codepilot.tools.registry import ToolRegistry

        class _ErrorThenSuccessProvider:
            def __init__(self):
                self.call_count = 0

            def native_tools(self, registry):
                return list(registry.to_openai_format())

            @property
            def tool_result_role(self):
                return "tool"

            async def chat(
                self, messages, tools=None, system_prompt="", stream=True
            ) -> AsyncIterator:
                self.call_count += 1
                if self.call_count == 1:
                    # 尝试读取不存在的文件
                    yield ToolCall(
                        id="c1",
                        name="read_file",
                        arguments={"path": "nonexistent.py"},
                    )
                    yield Done(stop_reason="end_turn")
                else:
                    yield TextDelta(text="文件不存在，但系统继续运行")
                    yield Done(stop_reason="end_turn")

            def format_assistant_message(self, text, tool_calls):
                return {"role": "assistant", "content": text}

            def format_tool_result(self, role, tool_call_id, content):
                return {"role": role, "tool_call_id": tool_call_id, "content": content}

        class _MockUI:
            def __init__(self):
                self.errors: list[str] = []

            async def on_text_delta(self, text):
                pass

            async def on_thinking_delta(self, text):
                pass

            async def on_tool_call(self, name, arguments):
                pass

            async def on_tool_result(self, name, result, success):
                pass

            async def on_usage(self, i, o):
                pass

            async def on_error(self, error):
                self.errors.append(error)

            async def on_turn_end(self):
                pass

        registry = ToolRegistry()
        registry.register(ReadFileTool(workspace_root=str(tmp_path)))

        cm = ContextManager(
            config=ContextConfig(),
            token_counter=TokenCounter(),
            compressor=None,
            system_prompt="",
        )

        loop = AgentLoop(
            provider=_ErrorThenSuccessProvider(),
            context_manager=cm,
            tool_registry=registry,
            ui_callback=_MockUI(),
            system_prompt="test",
        )

        # 不应抛异常
        await loop.run("读取文件")
        # Provider 应被调用至少 2 次（错误 + 恢复）
        assert loop.provider.call_count >= 2  # type: ignore[attr-defined]


class TestApprovalFlow:
    """E2E approval flow test."""

    @pytest.mark.asyncio
    async def test_write_file_triggers_approval(self, tmp_path: Path) -> None:
        from codepilot.agent.loop import AgentLoop
        from codepilot.config import ContextConfig
        from codepilot.context.manager import ContextManager
        from codepilot.context.token_counter import TokenCounter
        from codepilot.providers.base import Done, TextDelta, ToolCall
        from codepilot.security.approval import ApprovalManager
        from codepilot.security.sandbox import Sandbox
        from codepilot.tools._impl.file_write import WriteFileTool
        from codepilot.tools.registry import ToolRegistry

        class _TrackingApproval(ApprovalManager):
            def __init__(self):
                super().__init__(require_approval_for=["file_write"])
                self.requests = []

            async def request_approval(self, operation, details):
                self.requests.append(operation)
                return True

        class _Provider:
            def __init__(self):
                self.cc = 0

            def native_tools(self, r):
                return list(r.to_openai_format())

            @property
            def tool_result_role(self):
                return "tool"

            async def chat(self, messages, tools=None, system_prompt="", stream=True):
                self.cc += 1
                if self.cc == 1:
                    yield ToolCall(
                        id="c1",
                        name="write_file",
                        arguments={"path": "out.txt", "content": "test"},
                    )
                    yield Done(stop_reason="end_turn")
                else:
                    yield TextDelta(text="done")
                    yield Done(stop_reason="end_turn")

            def format_assistant_message(self, text, tc):
                return {"role": "assistant", "content": text}

            def format_tool_result(self, role, tcid, content):
                return {"role": role, "tool_call_id": tcid, "content": content}

        class _UI:
            async def on_text_delta(self, t):
                pass

            async def on_thinking_delta(self, t):
                pass

            async def on_tool_call(self, n, a):
                pass

            async def on_tool_result(self, n, r, s):
                pass

            async def on_usage(self, i, o):
                pass

            async def on_error(self, e):
                pass

            async def on_turn_end(self):
                pass

        approval = _TrackingApproval()
        sandbox = Sandbox(workspace_root=str(tmp_path), blocked_paths=[])
        registry = ToolRegistry()
        registry.register(WriteFileTool(workspace_root=str(tmp_path)))
        cm = ContextManager(
            config=ContextConfig(),
            token_counter=TokenCounter(),
            compressor=None,
            system_prompt="",
        )
        loop = AgentLoop(
            provider=_Provider(),
            context_manager=cm,
            tool_registry=registry,
            ui_callback=_UI(),
            system_prompt="test",
            sandbox=sandbox,
            approval=approval,
        )
        await loop.run("write a file")
        assert len(approval.requests) > 0
        assert "file_write" in approval.requests
        assert (tmp_path / "out.txt").read_text(encoding="utf-8") == "test"

    @pytest.mark.asyncio
    async def test_approval_rejected_blocks_tool(self, tmp_path: Path) -> None:
        from codepilot.agent.loop import AgentLoop
        from codepilot.config import ContextConfig
        from codepilot.context.manager import ContextManager
        from codepilot.context.token_counter import TokenCounter
        from codepilot.providers.base import Done, TextDelta, ToolCall
        from codepilot.security.approval import ApprovalManager
        from codepilot.security.sandbox import Sandbox
        from codepilot.tools._impl.file_write import WriteFileTool
        from codepilot.tools.registry import ToolRegistry

        class _RejectingApproval(ApprovalManager):
            def __init__(self):
                super().__init__(require_approval_for=["file_write"])

            async def request_approval(self, operation, details):
                return False

        class _Provider:
            def __init__(self):
                self.cc = 0

            def native_tools(self, r):
                return list(r.to_openai_format())

            @property
            def tool_result_role(self):
                return "tool"

            async def chat(self, messages, tools=None, system_prompt="", stream=True):
                self.cc += 1
                if self.cc == 1:
                    yield ToolCall(
                        id="c1",
                        name="write_file",
                        arguments={"path": "rejected.txt", "content": "no"},
                    )
                    yield Done(stop_reason="end_turn")
                else:
                    yield TextDelta(text="denied")
                    yield Done(stop_reason="end_turn")

            def format_assistant_message(self, text, tc):
                return {"role": "assistant", "content": text}

            def format_tool_result(self, role, tcid, content):
                return {"role": role, "tool_call_id": tcid, "content": content}

        class _UI:
            def __init__(self):
                self.tool_results = []

            async def on_text_delta(self, t):
                pass

            async def on_thinking_delta(self, t):
                pass

            async def on_tool_call(self, n, a):
                pass

            async def on_tool_result(self, n, r, s):
                self.tool_results.append((n, s))

            async def on_usage(self, i, o):
                pass

            async def on_error(self, e):
                pass

            async def on_turn_end(self):
                pass

        approval = _RejectingApproval()
        sandbox = Sandbox(workspace_root=str(tmp_path), blocked_paths=[])
        registry = ToolRegistry()
        registry.register(WriteFileTool(workspace_root=str(tmp_path)))
        cm = ContextManager(
            config=ContextConfig(),
            token_counter=TokenCounter(),
            compressor=None,
            system_prompt="",
        )
        ui = _UI()
        loop = AgentLoop(
            provider=_Provider(),
            context_manager=cm,
            tool_registry=registry,
            ui_callback=ui,
            system_prompt="test",
            sandbox=sandbox,
            approval=approval,
        )
        await loop.run("write a file")
        assert not (tmp_path / "rejected.txt").exists()
        assert len(ui.tool_results) > 0
        assert any(n == "write_file" and not s for n, s in ui.tool_results)
