"""Lint 重试服务。

替代 LintRetryMixin，通过组合注入到 AgentLoop。
"""

from __future__ import annotations

import time
from collections.abc import Callable
from typing import TYPE_CHECKING, Any

import structlog

from codepilot.providers.base import ToolCall
from codepilot.tools.registry import ToolResult

if TYPE_CHECKING:
    from codepilot.agent.events import UIEventService
    from codepilot.agent.session_recorder import SessionRecorderService
    from codepilot.agent.tool_executor import ToolExecutor
    from codepilot.context.manager import ContextManager
    from codepilot.hooks.registry import HookRegistry
    from codepilot.providers.base import BaseProvider

logger = structlog.get_logger(__name__)
MAX_LINT_RETRIES = 3


class LintRetryService:
    """Lint 重试服务。

    替代 LintRetryMixin，通过组合注入到 AgentLoop。
    """

    def __init__(
        self,
        provider: BaseProvider,
        context_manager: ContextManager,
        hook_registry: HookRegistry | None,
        max_lint_retries: int,
        ui_events: UIEventService,
        session_recorder: SessionRecorderService,
        tool_executor: ToolExecutor,
        is_cancelled: Callable[[], bool],
        get_tools_format: Callable[[], list[dict[str, Any]]],
    ) -> None:
        self._provider = provider
        self._context_manager = context_manager
        self._hook_registry = hook_registry
        self._max_lint_retries = max_lint_retries
        self._ui_events = ui_events
        self._session_recorder = session_recorder
        self._tool_executor = tool_executor
        self._is_cancelled = is_cancelled
        self._get_tools_format = get_tools_format
        # 延迟注入 ToolExecService（打破循环依赖）
        self._tool_exec: Any = None

    def set_tool_exec(self, tool_exec: Any) -> None:
        """延迟注入 ToolExecService，打破循环依赖。"""
        self._tool_exec = tool_exec

    async def handle_lint_retry(self, tc: ToolCall, result: str) -> str:  # noqa: PLR0915
        """处理 Lint 重试逻辑。

        若 hook_registry 可用且触发 should_retry，将 retry_message 作为
        tool_result 追加到消息历史，触发新一轮 LLM 调用（最多重试
        max_lint_retries 次，避免无限循环）。
        """
        path = tc.arguments.get("path")
        lint_retry_count = 0
        if self._hook_registry is None:
            return result

        hook_result = await self._hook_registry.trigger_tool_after(
            tc.name, path, result
        )
        while (
            hook_result is not None
            and hook_result["should_retry"]
            and lint_retry_count < self._max_lint_retries
        ):
            lint_retry_count += 1
            retry_msg = hook_result.get("retry_message") or ""
            logger.info(
                "Lint 错误触发重试",
                tool_name=tc.name,
                path=path,
                retry_count=lint_retry_count,
                max_retries=self._max_lint_retries,
            )
            lint_retry_text = (
                f"[Lint 修复尝试 {lint_retry_count}/"
                f"{self._max_lint_retries}] {retry_msg}"
            )
            await self._ui_events.emit_tool_result(
                tc.name, lint_retry_text, success=False
            )
            tool_result_role = self._provider.tool_result_role
            retry_tool_result = self._provider.format_tool_result(
                tool_result_role,
                tc.id,
                lint_retry_text,
            )
            await self._context_manager.add_message(tool_result_role, retry_tool_result)

            new_result = await self._call_llm_for_retry(tc)
            if new_result is None:
                break

            success = new_result.success
            new_result_str = str(new_result)
            await self._ui_events.emit_tool_result(tc.name, new_result_str, success)

            # 快速失败：如果 LLM 返回了与之前相同的内容，提前终止重试
            if new_result_str == result:
                logger.info(
                    "Lint 重试结果无变化，提前终止",
                    tool_name=tc.name,
                    retry_count=lint_retry_count,
                )
                break

            result = new_result_str
            hook_result = await self._hook_registry.trigger_tool_after(
                tc.name, path, result
            )

        return result

    async def _call_llm_for_retry(
        self, original_tool_call: ToolCall
    ) -> ToolResult | None:
        """在 lint 重试循环中调用 LLM 获取修复后的工具调用并执行。"""
        if self._is_cancelled():
            return None

        context = await self._context_manager.get_context()
        tools = self._get_tools_format()

        if self._tool_exec is None:
            logger.warning("ToolExecService 未注入，无法执行 lint 重试")
            return None

        call_result = await self._tool_exec.call_provider(context, tools)
        if call_result.error_msg is not None:
            logger.warning(
                "Lint 重试时 LLM 调用失败",
                original_tool=original_tool_call.name,
            )
            return None
        if self._is_cancelled():
            return None

        retry_text = call_result.accumulated_text
        retry_tool_calls = call_result.tool_calls

        assistant_msg = self._provider.format_assistant_message(
            retry_text, retry_tool_calls
        )
        await self._context_manager.add_message("assistant", assistant_msg)
        self._session_recorder.record_message("assistant", retry_text)

        if not retry_tool_calls:
            return None

        last_result: ToolResult | None = None
        tool_result_role = self._provider.tool_result_role
        for retry_tc in retry_tool_calls:
            await self._ui_events.emit_tool_call(retry_tc.name, retry_tc.arguments)
            start_time = time.monotonic()
            retry_result = await self._tool_executor.execute(retry_tc)
            duration_ms = int((time.monotonic() - start_time) * 1000)
            retry_result_str = str(retry_result)
            self._session_recorder.record_tool_call(
                retry_tc.name, retry_tc.arguments, retry_result_str, duration_ms
            )

            retry_tool_result_msg = self._provider.format_tool_result(
                tool_result_role, retry_tc.id, retry_result_str
            )
            await self._context_manager.add_message(
                tool_result_role, retry_tool_result_msg
            )
            last_result = retry_result

        return last_result


__all__ = ["LintRetryService", "MAX_LINT_RETRIES"]
