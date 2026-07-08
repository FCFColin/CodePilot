"""共享测试辅助函数、mocks 和 fixtures。

集中管理各测试模块的工厂函数和 mock 类，避免重复定义。
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from typing import Any

from pydantic import SecretStr

# 确保 legacy/python 在 sys.path 中（提供 codepilot.security 等旧模块）
_legacy_path = os.path.join(os.path.dirname(__file__), "..", "legacy", "python")
_legacy_path = os.path.abspath(_legacy_path)
if os.path.isdir(_legacy_path) and _legacy_path not in sys.path:
    # 插在最前面，但 _make_loop 会从 src/ 加载 AgentLoop
    sys.path.insert(0, _legacy_path)

from codepilot.config import (
    Config,
    ProviderConfig,
    SecurityConfig,
)
from codepilot.providers.base import ToolCall
from codepilot.session._record import SessionRecord
from codepilot.tools.registry import ToolResult


# ============================================================================
# _FakeCompletedProcess — 模拟 subprocess.CompletedProcess
# ============================================================================


class _FakeCompletedProcess:
    """模拟 subprocess.CompletedProcess[str]。"""

    def __init__(
        self,
        returncode: int = 0,
        stdout: str = "",
        stderr: str = "",
    ) -> None:
        self.returncode = returncode
        self.stdout = stdout
        self.stderr = stderr


# ============================================================================
# 环境辅助
# ============================================================================


def _clear_codepilot_env() -> None:
    """清除所有 CODEPILOT_ 前缀的环境变量，避免污染测试。"""
    for key in list(os.environ.keys()):
        if key.startswith("CODEPILOT_"):
            del os.environ[key]


# ============================================================================
# 配置工厂
# ============================================================================


def _make_config(
    tmp_path: Path | None = None,
    provider: str = "sensenova",
) -> Config:
    """构造测试用 Config。"""
    _clear_codepilot_env()
    kwargs: dict[str, Any] = {
        "provider": provider,
        "providers": {
            "sensenova": ProviderConfig(
                type="openai",
                api_key=SecretStr("sk-test-sensenova"),
                base_url="https://token.sensenova.cn/v1",
                model="sensenova-6.7-flash-lite",
                temperature=0.7,
            ),
            "xunfei": ProviderConfig(
                api_key=SecretStr("sk-test-xunfei"),
                base_url="https://maas-coding-api.cn-huabei-1.xf-yun.com/v2",
                model="astron-code-latest",
                temperature=1.0,
            ),
            "deepseek": ProviderConfig(
                type="openai",
                api_key=SecretStr("sk-test-deepseek"),
                base_url="https://api.deepseek.com",
                model="deepseek-reasoner",
            ),
            "anthropic": ProviderConfig(
                type="anthropic",
                api_key=SecretStr("sk-test-anthropic"),
                base_url="https://maas-coding-api.cn-huabei-1.xf-yun.com/anthropic",
                model="astron-code-latest",
            ),
        },
    }
    if tmp_path is not None:
        kwargs["security"] = SecurityConfig(
            workspace_root=str(tmp_path),
            blocked_paths=[],
        )
    return Config(**kwargs)


def _make_context_config(
    max_tokens: int = 1000,
    compression_threshold: float = 0.70,
    critical_threshold: float = 0.85,
    preserve_recent_turns: int = 2,
) -> ContextConfig:
    """构造测试用 ContextConfig。"""
    return ContextConfig(
        max_tokens=max_tokens,
        compression_threshold=compression_threshold,
        critical_threshold=critical_threshold,
        preserve_recent_turns=preserve_recent_turns,
    )


# ============================================================================
# Group A: _MockUI
# ============================================================================


class _MockUI:
    """收集 UI 事件用于断言。"""

    def __init__(self) -> None:
        self.text_deltas: list[str] = []
        self.thinking_deltas: list[str] = []
        self.tool_calls: list[tuple[str, dict[str, Any]]] = []
        self.tool_results: list[tuple[str, str, bool]] = []
        self.errors: list[str] = []
        self.usage_events: list[tuple[int, int]] = []
        self.turn_ends: int = 0

    async def on_text_delta(self, text: str) -> None:
        self.text_deltas.append(text)

    async def on_thinking_delta(self, text: str) -> None:
        self.thinking_deltas.append(text)

    async def on_tool_call(self, name: str, arguments: dict[str, Any]) -> None:
        self.tool_calls.append((name, arguments))

    async def on_tool_result(self, name: str, result: str, success: bool) -> None:
        self.tool_results.append((name, result, success))

    async def on_usage(self, input_tokens: int, output_tokens: int) -> None:
        self.usage_events.append((input_tokens, output_tokens))

    async def on_error(self, error: str) -> None:
        self.errors.append(error)

    async def on_turn_end(self) -> None:
        self.turn_ends += 1


# ============================================================================
# Group B: _ScriptedProvider
# ============================================================================


class _ScriptedProvider:
    """按预设序列返回 AgentEvent 的 mock provider。

    每次 chat() 调用按顺序消费 sequences 中的一个序列。
    可选在指定调用次数时抛出异常。
    """

    model = "test-model"

    def __init__(
        self,
        sequences: list[list[Any]] | None = None,
        raise_exc: Exception | None = None,
        raise_on_call: int | None = None,
    ) -> None:
        self._sequences = sequences or []
        self._raise_exc = raise_exc
        self._raise_on_call = raise_on_call
        self.call_count: int = 0
        self.captured_system_prompts: list[str] = []

    def native_tools(self, registry: Any) -> list[dict[str, Any]]:
        return list(registry.to_openai_format())

    @property
    def tool_result_role(self) -> str:
        return "tool"

    async def chat(
        self,
        messages: list[Any],
        tools: list[dict[str, Any]] | None = None,
        system_prompt: str = "",
        stream: bool = True,
    ) -> Any:
        self.captured_system_prompts.append(system_prompt)
        if self._raise_exc is not None and self.call_count == self._raise_on_call:
            self.call_count += 1
            raise self._raise_exc
        idx = min(self.call_count, len(self._sequences) - 1) if self._sequences else 0
        events = self._sequences[idx] if self._sequences else []
        self.call_count += 1
        for event in events:
            yield event

    def format_assistant_message(
        self,
        text: str,
        tool_calls: list[ToolCall],
    ) -> dict[str, Any]:
        msg: dict[str, Any] = {"role": "assistant", "content": text}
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

    def format_tool_result(
        self,
        role: str,
        tool_call_id: str,
        content: str,
    ) -> dict[str, Any]:
        return {
            "role": role,
            "tool_call_id": tool_call_id,
            "content": content,
        }


# ============================================================================
# Group C: _MockTool
# ============================================================================


class _MockTool:
    """测试用 mock 工具，可配置返回结果。"""

    name = "test_tool"
    description = "A mock tool"
    idempotent = True

    def __init__(self, result: ToolResult | None = None) -> None:
        self.execute_called: bool = False
        self.execute_args: dict[str, Any] | None = None
        self._result: ToolResult = result or ToolResult.ok("mock result")

    def get_parameters(self) -> dict[str, Any]:
        return {"type": "object", "properties": {}}

    async def execute(
        self,
        arguments: dict[str, Any],
        sandbox: Any = None,
        approval: Any = None,
    ) -> ToolResult:
        self.execute_called = True
        self.execute_args = arguments
        path = arguments.get("path", "")
        if path == "fail":
            return ToolResult.fail("execution failed")
        return self._result

    def to_openai_format(self) -> dict[str, Any]:
        return {"type": "function", "function": {"name": "test_tool"}}

    def to_anthropic_format(self) -> dict[str, Any]:
        return {"name": "test_tool"}


# ============================================================================
# Group D: _MockUndoTracker
# ============================================================================


class _MockUndoTracker:
    """模拟撤销追踪器，支持多种 read_file 模式。"""

    def __init__(self) -> None:
        self.pushed: list[tuple[str, str | None]] = []
        self._existing: dict[str, str | None] = {}

    def read_file(self, path: str) -> str | None:
        if path in self._existing:
            return self._existing[path]
        if os.path.isfile(path):
            with open(path, encoding="utf-8") as f:
                return f.read()
        if "existing" in path:
            return "old content"
        return None

    def push(self, path: str, content: str | None) -> None:
        self.pushed.append((path, content))


# ============================================================================
# Group E: _make_record
# ============================================================================


def _make_record(**overrides: Any) -> SessionRecord:
    """构造测试用 SessionRecord。"""
    record: SessionRecord = {
        "session_id": "test1234-1700000000",
        "start_time": "2026-01-01T00:00:00",
        "end_time": None,
        "workspace_root": "/tmp/test",
        "messages": [],
        "tool_calls": [],
        "token_usage": {"input_tokens": 100, "output_tokens": 50, "total": 150},
        "provider": "deepseek",
        "model": "astron-code-latest",
    }
    record.update(overrides)
    return record


# ============================================================================
# Group F: _make_context_manager & _make_loop
# ============================================================================


def _make_context_manager():
    """创建测试用 ContextManager（默认配置，无压缩器）。"""
    from codepilot.config import ContextConfig
    from codepilot.context.manager import ContextManager
    from codepilot.context.token_counter import TokenCounter

    return ContextManager(
        config=ContextConfig(),
        token_counter=TokenCounter(),
        compressor=None,
        system_prompt="",
    )


def _make_loop(
    provider: _ScriptedProvider | None = None,
    context_manager=None,
    tool_registry=None,
    **kwargs: Any,
):
    """创建测试用 AgentLoop。"""
    from aiolimiter import AsyncLimiter
    from codepilot.agent.loop import AgentLoop
    from codepilot.providers.base import Done, TextDelta
    from codepilot.tools.registry import ToolRegistry

    if provider is None:
        provider = _ScriptedProvider(
            sequences=[[TextDelta(text="ok"), Done(stop_reason="end_turn")]]
        )
    kwargs.setdefault("llm_limiter", AsyncLimiter(100000, 1))
    kwargs.setdefault("tool_limiter", AsyncLimiter(100000, 1))
    return AgentLoop(
        provider=provider,
        context_manager=context_manager or _make_context_manager(),
        tool_registry=tool_registry or ToolRegistry(),
        system_prompt="test",
        **kwargs,
    )
