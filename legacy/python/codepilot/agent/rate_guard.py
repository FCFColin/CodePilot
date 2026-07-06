"""工具执行与速率保护服务。

替代 ToolExecMixin，通过组合注入到 AgentLoop。
"""

from __future__ import annotations

import asyncio
import json
import time
from collections.abc import Callable
from typing import TYPE_CHECKING, Any, cast

import structlog

from codepilot.agent._metrics import ToolMetricsRecorder
from codepilot_foundation.exceptions import ProviderError
from codepilot.providers.base import (
    Done,
    Message,
    TextDelta,
    ThinkingDelta,
    ToolCall,
    Usage,
)
from codepilot.tools.registry import ToolResult

if TYPE_CHECKING:
    from codepilot.agent.events import UIEventService
    from codepilot.agent.lint_retry import LintRetryService
    from codepilot.agent.session_recorder import SessionRecorderService
    from codepilot.agent.tool_executor import ToolExecutor
    from codepilot.context.manager import ContextManager
    from codepilot.providers.base import BaseProvider

logger = structlog.get_logger(__name__)

_LOOP_DETECTION_MSG = (
    "\n\n⚠️ 检测到重复调用模式："
    "连续 3 次调用 {tool_name} 且参数相似。"
    "请尝试不同的方法或策略。"
    "如果当前方法不奏效，考虑：\n"
    "1. 换一种实现方式\n"
    "2. 先检查当前状态再决定下一步\n"
    "3. 将问题分解为更小的步骤"
)

READONLY_TOOL_NAMES = frozenset(
    {
        "read_file",
        "search_code",
        "list_files",
        "web_fetch",
        "diagnose",
        "get_context",
        "plan",
    }
)
# 标记: 旧 READONLY_TOOL_NAMES 保留为 fallback，
# 新代码使用 ToolRegistry 中工具声明的 readonly 属性。
# 详见 Phase 2: https://github.com/anomalyco/opencode/issues


class _ToolExecResult:
    """execute_tools 的返回值。"""

    __slots__ = ("tool_call_count", "early_return")

    def __init__(
        self,
        tool_call_count: int,
        early_return: str | None,
    ) -> None:
        self.tool_call_count = tool_call_count
        self.early_return = early_return


class _ProviderCallResult:
    """call_provider 的返回值。"""

    __slots__ = (
        "accumulated_text",
        "accumulated_thinking",
        "tool_calls",
        "stop_reason",
        "error_msg",
    )

    def __init__(
        self,
        accumulated_text: str,
        accumulated_thinking: str,
        tool_calls: list[ToolCall],
        stop_reason: str,
        error_msg: str | None,
    ) -> None:
        self.accumulated_text = accumulated_text
        self.accumulated_thinking = accumulated_thinking
        self.tool_calls = tool_calls
        self.stop_reason = stop_reason
        self.error_msg = error_msg


class ToolExecService:
    """工具执行与速率保护服务。

    替代 ToolExecMixin，通过组合注入到 AgentLoop。
    """

    def __init__(
        self,
        provider: BaseProvider,
        context_manager: ContextManager,
        tool_executor: ToolExecutor,
        max_tool_calls_per_turn: int,
        is_cancelled: Callable[[], bool],
        loop_detector: Any,
        ui_events: UIEventService,
        session_recorder: SessionRecorderService,
        lint_retry: LintRetryService,
        tool_limiter: Any | None = None,
        tool_registry: Any | None = None,
    ) -> None:
        self._provider = provider
        self._context_manager = context_manager
        self._tool_executor = tool_executor
        self._max_tool_calls_per_turn = max_tool_calls_per_turn
        self._is_cancelled = is_cancelled
        self._loop_detector = loop_detector
        self._ui_events = ui_events
        self._session_recorder = session_recorder
        self._lint_retry = lint_retry
        self._tool_limiter = tool_limiter
        self._tool_registry = tool_registry
        self._effective_system_prompt: str = ""
        self._metrics_recorder = ToolMetricsRecorder()
        self._loop_force_stop_count = 0
        self._goal_mode: bool = False

    def _is_readonly_tool(self, name: str) -> bool:
        """通过 ToolRegistry 判断工具是否为只读。
        
        优先使用工具声明的 readonly 属性，fallback 到硬编码列表。
        """
        if self._tool_registry is not None:
            tool = self._tool_registry.get(name)
            if tool is not None:
                return tool.readonly
        return name in READONLY_TOOL_NAMES

    @property
    def effective_system_prompt(self) -> str:
        return self._effective_system_prompt

    @effective_system_prompt.setter
    def effective_system_prompt(self, value: str) -> None:
        self._effective_system_prompt = value

    @property
    def goal_mode(self) -> bool:
        return self._goal_mode

    @goal_mode.setter
    def goal_mode(self, value: bool) -> None:
        self._goal_mode = value

    async def call_provider(  # noqa: PLR0915
        self, context: list[dict[str, Any]], tools: list[dict[str, Any]]
    ) -> _ProviderCallResult:
        """调用 provider.chat 并流式处理 AgentEvent。"""
        text_parts: list[str] = []
        thinking_parts: list[str] = []
        tool_calls: list[ToolCall] = []
        stop_reason = ""
        start_time = time.monotonic()
        input_tokens = 0
        output_tokens = 0

        try:
            async for event in self._provider.chat(
                cast(list[Message], context),
                tools=tools,
                system_prompt=self._effective_system_prompt,
                stream=True,
            ):
                if self._is_cancelled():
                    break

                if isinstance(event, TextDelta):
                    text_parts.append(event.text)
                    await self._ui_events.emit_text_delta(event.text)
                elif isinstance(event, ThinkingDelta):
                    thinking_parts.append(event.text)
                    await self._ui_events.emit_thinking_delta(event.text)
                elif isinstance(event, ToolCall):
                    tool_calls.append(event)
                elif isinstance(event, Usage):
                    input_tokens = event.input_tokens
                    output_tokens = event.output_tokens
                    await self._context_manager.update_usage(
                        event.input_tokens, event.output_tokens
                    )
                    await self._ui_events.emit_usage(
                        event.input_tokens, event.output_tokens
                    )
                elif isinstance(event, Done):
                    stop_reason = event.stop_reason
                    break
        except ProviderError as e:
            error_msg = f"[LLM 调用失败: {e}]"
            logger.exception("Provider 调用失败")
            await self._ui_events.emit_error(error_msg)
            return _ProviderCallResult(
                accumulated_text="".join(text_parts),
                accumulated_thinking="".join(thinking_parts),
                tool_calls=tool_calls,
                stop_reason=stop_reason,
                error_msg=error_msg,
            )
        finally:
            latency_ms = (time.monotonic() - start_time) * 1000
            self._metrics_recorder.record_llm_call(
                input_tokens=input_tokens,
                output_tokens=output_tokens,
                latency_ms=latency_ms,
            )

        return _ProviderCallResult(
            accumulated_text="".join(text_parts),
            accumulated_thinking="".join(thinking_parts),
            tool_calls=tool_calls,
            stop_reason=stop_reason,
            error_msg=None,
        )

    async def execute_tools(  # noqa: PLR0915
        self, tool_calls: list[ToolCall], tool_call_count: int
    ) -> _ToolExecResult:
        """执行工具调用列表，含循环检测、速率限制、lint 重试。"""
        # ---- 阶段 1：前置检查 ----
        for _ in tool_calls:
            tool_call_count += 1
            if not self._goal_mode and tool_call_count > self._max_tool_calls_per_turn:
                limit_msg = (
                    f"\n[已达到单轮工具调用上限 "
                    f"({self._max_tool_calls_per_turn})，停止执行]"
                )
                logger.warning(
                    "达到工具调用上限",
                    limit=self._max_tool_calls_per_turn,
                )
                await self._ui_events.emit_error(limit_msg.strip())
                return _ToolExecResult(
                    tool_call_count=tool_call_count,
                    early_return=limit_msg,
                )

        if self._is_cancelled():
            return _ToolExecResult(
                tool_call_count=tool_call_count,
                early_return="",
            )

        if self._tool_limiter is not None:
            for _ in tool_calls:
                await self._tool_limiter.acquire()

        # ---- 阶段 2：分组执行 ----
        readonly_indices: list[int] = []
        non_readonly_indices: list[int] = []
        for i, tc in enumerate(tool_calls):
            if self._is_readonly_tool(tc.name):
                readonly_indices.append(i)
            else:
                non_readonly_indices.append(i)

        indexed_results: dict[int, tuple[ToolCall, str, bool, int]] = {}

        if readonly_indices:
            readonly_tasks = []
            for i in readonly_indices:
                tc = tool_calls[i]
                readonly_tasks.append(self._execute_single_tool(tc))
            readonly_outcomes = await asyncio.gather(*readonly_tasks)

            for i, outcome in zip(readonly_indices, readonly_outcomes, strict=False):
                tc = tool_calls[i]
                result_obj, duration_ms = outcome
                await self._record_and_store(
                    tc, result_obj, duration_ms, indexed_results, i
                )

        for i in non_readonly_indices:
            if self._is_cancelled():
                break

            tc = tool_calls[i]
            result_obj, duration_ms = await self._execute_single_tool(tc)
            await self._record_and_store(
                tc, result_obj, duration_ms, indexed_results, i, lint_retry=True
            )

        # ---- 阶段 3：按原始顺序写入 context_manager ----
        tool_result_role = self._provider.tool_result_role
        for i in range(len(tool_calls)):
            if i not in indexed_results:
                continue
            tc, result_str, _success, _duration_ms = indexed_results[i]
            try:
                tool_result_msg = self._provider.format_tool_result(
                    tool_result_role, tc.id, result_str
                )
            except Exception as e:
                logger.warning("format_tool_result 失败", error=str(e))
                continue
            await self._context_manager.add_message(tool_result_role, tool_result_msg)

        return _ToolExecResult(
            tool_call_count=tool_call_count,
            early_return=None,
        )

    async def _record_and_store(
        self,
        tc: ToolCall,
        result_obj: ToolResult,
        duration_ms: int,
        indexed_results: dict[int, tuple[ToolCall, str, bool, int]],
        index: int,
        *,
        lint_retry: bool = False,
    ) -> None:
        """记录工具执行结果并存储到 indexed_results。"""
        result_str = await self._record_tool_outcome(tc, result_obj, duration_ms)
        if lint_retry:
            result_str = await self._lint_retry.handle_lint_retry(tc, result_str)
        indexed_results[index] = (
            tc,
            result_str,
            result_obj.success,
            duration_ms,
        )

    async def _execute_single_tool(self, tool_call: ToolCall) -> tuple[ToolResult, int]:
        """执行单个工具调用并计时。"""
        return await self._tool_executor.execute_with_timing(tool_call)

    async def _record_tool_outcome(
        self, tc: ToolCall, result_obj: ToolResult, duration_ms: int
    ) -> str:
        """处理单个工具执行结果：发射 UI 回调、记录 session、循环检测。"""
        success = result_obj.success
        result_str = str(result_obj)

        # 指标记录
        self._metrics_recorder.record_tool_call(tc.name, duration_ms=duration_ms, error=not success)
        if not success:
            err = result_obj.error or ""
            if "path" in err and any(kw in err for kw in ("blocked", "validation failed", "escapes", "sensitive")):
                self._metrics_recorder.record_security_block("path")
            elif "command" in err and any(kw in err for kw in ("blocked", "validation failed", "rejected", "interactive")):
                self._metrics_recorder.record_security_block("command")

        await self._ui_events.emit_tool_call(tc.name, tc.arguments)
        await self._ui_events.emit_tool_result(tc.name, result_str, success)
        self._session_recorder.record_tool_call(
            tc.name, tc.arguments, result_str, duration_ms
        )
        tool_msg = (
            f"[{tc.name}]"
            f" {json.dumps(tc.arguments, ensure_ascii=False)[:100]}"
            f"\n→ {result_str[:200]}"
        )
        self._session_recorder.record_message("tool", tool_msg)
        if self._loop_detector.record_call(tc.name, tc.arguments):
            self._loop_detected = True
            self._loop_force_stop_count += 1
            # Goal Mode 下需要更多连续重复才触发硬终止
            force_stop_threshold = 3 if self._goal_mode else 2
            if self._loop_force_stop_count >= force_stop_threshold:
                result_str += "\n\n[强制终止：已连续多次检测到重复调用模式]"
            else:
                result_str += _LOOP_DETECTION_MSG.format(tool_name=tc.name)
        return result_str

    async def execute_tool(self, tool_call: ToolCall) -> ToolResult:
        """执行单个工具调用，返回结构化结果。"""
        return await self._tool_executor.execute(tool_call)

    @property
    def loop_detected(self) -> bool:
        return getattr(self, "_loop_detected", False)

    @loop_detected.setter
    def loop_detected(self, value: bool) -> None:
        self._loop_detected = value

    @property
    def loop_force_stopped(self) -> bool:
        return getattr(self, "_loop_force_stop_count", 0) >= 2


__all__ = [
    "ToolExecService",
    "READONLY_TOOL_NAMES",
    "_ToolExecResult",
    "_ProviderCallResult",
]
