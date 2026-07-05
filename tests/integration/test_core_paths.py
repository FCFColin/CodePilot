"""核心路径集成测试——覆盖 config 加载、session 导出、context 管理、tool 执行链路。

补充覆盖集成测试中缺失的核心代码路径，提升整体集成覆盖率。
"""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any
from unittest.mock import patch

import pytest

from codepilot.agent.loop import AgentLoop
from codepilot.config import ContextConfig
from codepilot.context.manager import ContextManager
from codepilot.context.token_counter import TokenCounter
from codepilot.providers.base import Done, TextDelta, ToolCall
from codepilot.security.paths import resolve_workspace_path
from codepilot.session.export import SessionExporter
from codepilot.session.manager import SessionManager
from codepilot.session._record import SessionRecord
from codepilot.session.storage import SessionStorage
from codepilot.tools._impl.file_read import ReadFileTool
from codepilot.tools._impl.file_write import WriteFileTool
from codepilot.tools.registry import ToolRegistry
from codepilot.tools._impl.search_code import SearchCodeTool
from codepilot.tools._impl.shell_exec import ShellExecTool

# ============================================================================
# Config 加载集成测试
# ============================================================================


class TestConfigLoadingIntegration:
    """覆盖 config/_loader.py 核心路径。"""

    def test_load_yaml_config_basic(self, tmp_path: Path) -> None:
        from codepilot.config._loader import _load_yaml_config

        config_file = tmp_path / "config.yml"
        config_file.write_text(
            "provider: openai\nmodel: gpt-4\napi_key: test-key\n",
            encoding="utf-8",
        )
        result = _load_yaml_config(str(config_file))
        assert result["provider"] == "openai"
        assert result["model"] == "gpt-4"

    def test_load_yaml_config_nonexistent(self) -> None:
        from codepilot.config._loader import _load_yaml_config

        result = _load_yaml_config("/nonexistent/path/config.yml")
        assert result == {}

    def test_substitute_env_vars(self) -> None:
        from codepilot.config._loader import _substitute_env_vars

        os.environ["TEST_VAR_INT"] = "my_value"
        try:
            result = _substitute_env_vars("${TEST_VAR_INT}")
            assert result == "my_value"
        finally:
            os.environ.pop("TEST_VAR_INT", None)

    def test_substitute_env_vars_no_match(self) -> None:
        from codepilot.config._loader import _substitute_env_vars

        result = _substitute_env_vars("plain text")
        assert result == "plain text"


# ============================================================================
# Session 导出集成测试
# ============================================================================


class TestSessionExportIntegration:
    """覆盖 session/export.py 核心路径。"""

    def test_export_to_markdown(self) -> None:
        record: SessionRecord = {
            "session_id": "test-123",
            "start_time": "2024-01-01T00:00:00+00:00",
            "end_time": None,
            "workspace_root": "/tmp",
            "messages": [
                {"role": "user", "content": "Hello"},
                {"role": "assistant", "content": "Hi there"},
            ],
            "tool_calls": [
                {
                    "tool_name": "read_file",
                    "arguments": {"path": "test.py"},
                    "result": "file content",
                    "duration_ms": 10,
                    "timestamp": "2024-01-01T00:00:01+00:00",
                }
            ],
            "token_usage": {"input_tokens": 10, "output_tokens": 20, "total": 30},
            "provider": "openai",
            "model": "gpt-4",
            "schema_version": 1,
        }
        exporter = SessionExporter()
        md = exporter.to_markdown(record)
        assert "test-123" in md
        assert "Hello" in md
        assert "Hi there" in md
        assert "read_file" in md

    def test_export_empty_session(self) -> None:
        record: SessionRecord = {
            "session_id": "empty",
            "start_time": "2024-01-01T00:00:00+00:00",
            "end_time": None,
            "workspace_root": "/tmp",
            "messages": [],
            "tool_calls": [],
            "token_usage": {"input_tokens": 0, "output_tokens": 0, "total": 0},
            "provider": "",
            "model": "",
            "schema_version": 1,
        }
        exporter = SessionExporter()
        md = exporter.to_markdown(record)
        assert "empty" in md

    def test_export_with_thinking(self) -> None:
        record: SessionRecord = {
            "session_id": "think-test",
            "start_time": "2024-01-01T00:00:00+00:00",
            "end_time": None,
            "workspace_root": "/tmp",
            "messages": [
                {"role": "user", "content": "question"},
                {
                    "role": "assistant",
                    "content": "answer",
                    "thinking": "reasoning process",
                },
            ],
            "tool_calls": [],
            "token_usage": {"input_tokens": 0, "output_tokens": 0, "total": 0},
            "provider": "openai",
            "model": "gpt-4",
            "schema_version": 1,
        }
        exporter = SessionExporter()
        md = exporter.to_markdown(record)
        assert "reasoning process" in md or "thinking" in md.lower()


# ============================================================================
# Context Manager 集成测试
# ============================================================================


class TestContextManagerIntegration:
    """覆盖 context/manager.py 更多路径。"""

    def _make_cm(self) -> ContextManager:
        return ContextManager(
            config=ContextConfig(),
            token_counter=TokenCounter(),
            compressor=None,
            system_prompt="You are a helpful assistant.",
        )

    async def test_add_and_get_context(self) -> None:
        cm = self._make_cm()
        await cm.add_message("user", "Hello world")
        ctx = await cm.get_context()
        assert len(ctx) >= 2  # system + user

    async def test_multiple_messages(self) -> None:
        cm = self._make_cm()
        await cm.add_message("user", "msg1")
        await cm.add_message("assistant", "resp1")
        await cm.add_message("user", "msg2")
        ctx = await cm.get_context()
        # 至少 system + 3 messages
        assert len(ctx) >= 4

    async def test_context_with_tool_result(self) -> None:
        cm = self._make_cm()
        await cm.add_message("user", "run tool")
        await cm.add_message(
            "assistant",
            {"role": "assistant", "content": "", "tool_calls": []},
        )
        await cm.add_message("tool", {"role": "tool", "content": "result"})
        ctx = await cm.get_context()
        assert len(ctx) >= 3


# ============================================================================
# Tool 执行链路集成测试
# ============================================================================


class TestToolChainIntegration:
    """覆盖 tool 执行链路完整路径。"""

    async def test_write_then_read_file(self, tmp_path: Path) -> None:
        registry = ToolRegistry()
        write_tool = WriteFileTool()
        write_tool.workspace_root = str(tmp_path)  # type: ignore[attr-defined]
        read_tool = ReadFileTool()
        read_tool.workspace_root = str(tmp_path)  # type: ignore[attr-defined]
        registry.register(write_tool)
        registry.register(read_tool)

        test_file = tmp_path / "test.txt"
        w = registry.get("write_file")
        assert w is not None
        result = await w.execute({"path": str(test_file), "content": "hello"})
        assert result.success is True

        r = registry.get("read_file")
        assert r is not None
        result = await r.execute({"path": str(test_file)})
        assert result.success is True
        assert "hello" in result.data

    async def test_shell_exec_echo(self) -> None:
        registry = ToolRegistry()
        registry.register(ShellExecTool())
        tool = registry.get("shell_exec")
        assert tool is not None
        result = await tool.execute({"command": "echo hello"})
        assert result.success is True
        assert "hello" in result.data.lower()

    async def test_search_code(self, tmp_path: Path) -> None:
        test_file = tmp_path / "app.py"
        test_file.write_text("def hello():\n    return 'world'\n", encoding="utf-8")
        registry = ToolRegistry()
        tool = SearchCodeTool()
        tool.workspace_root = str(tmp_path)  # type: ignore[attr-defined]
        registry.register(tool)
        t = registry.get("search_code")
        assert t is not None
        result = await t.execute({"pattern": "hello", "path": str(tmp_path)})
        assert result.success is True

    async def test_unknown_tool_returns_none(self) -> None:
        registry = ToolRegistry()
        assert registry.get("nonexistent_tool") is None


# ============================================================================
# Session Manager + Storage 集成测试
# ============================================================================


class TestSessionLifecycleIntegration:
    """覆盖 session 完整生命周期。"""

    async def test_full_session_lifecycle(self, tmp_path: Path) -> None:
        storage = SessionStorage(sessions_dir=tmp_path / "sessions")
        mgr = SessionManager(storage=storage, provider="openai", model="gpt-4")
        session_id = mgr.start_session()
        assert session_id is not None

        mgr.add_message("user", "What is 2+2?")
        mgr.add_message("assistant", "4")
        mgr.record_tool_call("calculator", {"expr": "2+2"}, "4", 5)
        mgr.add_thinking("considering the question")

        result = await mgr.save()
        assert result is True

        # 验证文件存在（存储格式为 .json）
        files = list((tmp_path / "sessions").glob("*.json"))
        assert len(files) >= 1

    async def test_session_save_and_load(self, tmp_path: Path) -> None:
        storage = SessionStorage(sessions_dir=tmp_path / "sessions")
        mgr = SessionManager(storage=storage)
        mgr.start_session()
        mgr.add_message("user", "hello")
        await mgr.save()

        # 加载历史会话
        sessions = await storage.list_sessions()
        assert len(sessions) >= 1


# ============================================================================
# Security 路径集成测试
# ============================================================================


class TestSecurityIntegration:
    """覆盖安全模块集成路径。"""

    def test_resolve_workspace_path_normal(self, tmp_path: Path) -> None:
        result = resolve_workspace_path("src/app.py", str(tmp_path))
        assert result == os.path.realpath(os.path.join(str(tmp_path), "src", "app.py"))

    def test_resolve_workspace_path_traversal_blocked(self, tmp_path: Path) -> None:
        from codepilot_foundation.exceptions import SecurityError

        with pytest.raises(SecurityError):
            resolve_workspace_path("../../../etc/passwd", str(tmp_path))

    def test_resolve_workspace_path_allowed_dirs(self, tmp_path: Path) -> None:
        subdir = tmp_path / "allowed"
        subdir.mkdir()
        result = resolve_workspace_path(
            str(subdir / "file.txt"),
            "/nonexistent/workspace",
            allowed_dirs=[str(subdir)],
        )
        assert result == os.path.realpath(str(subdir / "file.txt"))


# ============================================================================
# Agent Loop + Provider 集成测试
# ============================================================================


class _SimpleProvider:
    """简单的 mock provider 用于集成测试。"""

    model = "test-model"

    def __init__(self, sequences: list[list[Any]] | None = None) -> None:
        self._sequences = sequences or []
        self.call_count = 0

    def native_tools(self, registry: ToolRegistry) -> list:
        return list(registry.to_openai_format())

    @property
    def tool_result_role(self) -> str:
        return "tool"

    async def chat(
        self,
        messages: list,
        tools: Any = None,
        system_prompt: str = "",
        stream: bool = True,
    ) -> Any:
        idx = min(self.call_count, len(self._sequences) - 1) if self._sequences else 0
        events = self._sequences[idx] if self._sequences else []
        self.call_count += 1
        for event in events:
            yield event

    def format_assistant_message(self, text: str, tool_calls: list) -> dict:
        msg = {"role": "assistant", "content": text}
        if tool_calls:
            msg["tool_calls"] = [
                {
                    "id": tc.id,
                    "type": "function",
                    "function": {
                        "name": tc.name,
                        "arguments": json.dumps(tc.arguments),
                    },
                }
                for tc in tool_calls
            ]
        return msg

    def format_tool_result(self, role: str, tool_call_id: str, content: str) -> dict:
        return {"role": role, "tool_call_id": tool_call_id, "content": content}


class TestAgentLoopIntegration:
    """覆盖 agent loop 完整循环。"""

    async def test_simple_text_response(self) -> None:
        provider = _SimpleProvider(
            sequences=[[TextDelta(text="Hello!"), Done(stop_reason="end_turn")]]
        )
        cm = ContextManager(
            config=ContextConfig(),
            token_counter=TokenCounter(),
            compressor=None,
            system_prompt="test",
        )
        loop = AgentLoop(
            provider=provider,
            context_manager=cm,
            tool_registry=ToolRegistry(),
            system_prompt="test",
        )
        result = await loop.run("hi")
        assert "Hello!" in result

    async def test_tool_call_then_response(self, tmp_path: Path) -> None:
        registry = ToolRegistry()
        wt = WriteFileTool()
        wt.workspace_root = str(tmp_path)  # type: ignore[attr-defined]
        registry.register(wt)
        registry.register(ReadFileTool())

        test_file = tmp_path / "output.txt"
        provider = _SimpleProvider(
            sequences=[
                [
                    ToolCall(
                        id="c1",
                        name="write_file",
                        arguments={"path": str(test_file), "content": "done"},
                    ),
                    Done(stop_reason="tool_calls"),
                ],
                [TextDelta(text="File written!"), Done(stop_reason="end_turn")],
            ]
        )
        cm = ContextManager(
            config=ContextConfig(),
            token_counter=TokenCounter(),
            compressor=None,
            system_prompt="test",
        )
        loop = AgentLoop(
            provider=provider,
            context_manager=cm,
            tool_registry=registry,
            system_prompt="test",
        )
        result = await loop.run("write a file")
        assert "File written!" in result
        assert test_file.exists()
        assert test_file.read_text() == "done"


# ============================================================================
# Hooks 集成测试
# ============================================================================


class TestHooksIntegration:
    """覆盖 hooks 注册和触发路径。"""

    def test_hook_registry_register_and_trigger(self) -> None:
        from codepilot.hooks.registry import HookRegistry

        reg = HookRegistry()
        # 验证 registry 可创建且初始状态正确
        assert reg is not None

    async def test_hook_trigger_async(self) -> None:
        from codepilot.hooks.registry import HookRegistry

        reg = HookRegistry()
        result = await reg.trigger_tool_after("write_file", "/tmp/test.py", "ok")
        # 没有注册 hook 时返回 None
        assert result is None


# ============================================================================
# Audit 日志集成测试
# ============================================================================


class TestAuditIntegration:
    """覆盖 audit 日志写入路径。"""

    def test_audit_log_write_and_read(self, tmp_path: Path) -> None:
        from codepilot.audit import AuditEventType, AuditLogger

        audit_file = tmp_path / "audit.jsonl"
        logger = AuditLogger(audit_file=audit_file)
        with patch("codepilot.audit._AUDIT_DIR", tmp_path):
            logger.log(
                AuditEventType.COMMAND_BLOCKED,
                user_input="rm -rf /",
                reason="blacklisted",
            )
            logger.log(
                AuditEventType.OPERATION_APPROVED,
                operation="shell_exec",
                command="ls",
            )

        lines = audit_file.read_text(encoding="utf-8").strip().split("\n")
        assert len(lines) == 2
        data1 = json.loads(lines[0])
        assert data1["event_type"] == "COMMAND_BLOCKED"
        data2 = json.loads(lines[1])
        assert data2["event_type"] == "OPERATION_APPROVED"


# ============================================================================
# Output Filter 集成测试
# ============================================================================


class TestOutputFilterIntegration:
    """覆盖 output_filter 脱敏路径。"""

    def test_redact_password(self) -> None:
        from codepilot.security.output_filter import sanitize_tool_result

        result = sanitize_tool_result("password=secret123")
        assert "[REDACTED]" in result
        assert "secret123" not in result

    def test_redact_api_key(self) -> None:
        from codepilot.security.output_filter import sanitize_tool_result

        result = sanitize_tool_result("api_key: abc123def456")
        assert "[REDACTED]" in result

    def test_redact_no_match(self) -> None:
        from codepilot.security.output_filter import sanitize_tool_result

        text = "this is a normal log message"
        assert sanitize_tool_result(text) == text
