"""向后兼容方法：委托到服务组件。

这些函数接受 AgentLoop 实例作为第一个参数，
在 loop.py 中作为属性绑定到 AgentLoop 类。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

import structlog

from codepilot.providers.base import ToolCall

if TYPE_CHECKING:
    from codepilot.agent.loop import AgentLoop

logger = structlog.get_logger(__name__)


async def _save_session(self: AgentLoop) -> None:
    await self._session_recorder.save_session()


def _record_session_message(self: AgentLoop, role: str, content: str) -> None:
    self._session_recorder.record_message(role, content)


def _record_tool_call(
    self: AgentLoop,
    name: str,
    arguments: dict[str, Any],
    result: str,
    duration_ms: int,
) -> None:
    self._session_recorder.record_tool_call(name, arguments, result, duration_ms)


async def _emit_text_delta(self: AgentLoop, text: str) -> None:
    await self._ui_events.emit_text_delta(text)


async def _emit_thinking_delta(self: AgentLoop, text: str) -> None:
    await self._ui_events.emit_thinking_delta(text)


async def _emit_usage(self: AgentLoop, input_tokens: int, output_tokens: int) -> None:
    await self._ui_events.emit_usage(input_tokens, output_tokens)


async def _emit_error(self: AgentLoop, error: str) -> None:
    await self._ui_events.emit_error(error)


async def _emit_tool_call(
    self: AgentLoop, name: str, arguments: dict[str, Any]
) -> None:
    await self._ui_events.emit_tool_call(name, arguments)


async def _emit_tool_result(
    self: AgentLoop, name: str, result: str, success: bool
) -> None:
    await self._ui_events.emit_tool_result(name, result, success)


async def _emit_turn_end(self: AgentLoop) -> None:
    await self._ui_events.emit_turn_end()


async def _call_provider(
    self: AgentLoop,
    context: list[dict[str, Any]],
    tools: list[dict[str, Any]],
) -> Any:
    return await self._tool_exec.call_provider(context, tools)


async def _execute_tools(
    self: AgentLoop, tool_calls: list[ToolCall], tool_call_count: int
) -> Any:
    return await self._tool_exec.execute_tools(tool_calls, tool_call_count)


async def _execute_tool(self: AgentLoop, tool_call: ToolCall) -> Any:
    return await self._tool_exec.execute_tool(tool_call)


async def _handle_lint_retry(self: AgentLoop, tc: ToolCall, result: str) -> str:
    return await self._lint_retry.handle_lint_retry(tc, result)


async def _call_llm_for_retry(self: AgentLoop, original_tool_call: ToolCall) -> Any:
    return await self._lint_retry._call_llm_for_retry(original_tool_call)


async def _emit_event(self: AgentLoop, fn: Any, *args: Any, **kwargs: Any) -> None:
    """向后兼容：通用事件发射方法。"""
    if self._ui_events.ui_callback is None:
        return
    try:
        await fn(*args, **kwargs)
    except Exception:
        logger.exception("UI 事件发射失败")
