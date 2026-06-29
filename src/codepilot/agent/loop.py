"""Agent 核心循环。

实现 agentic tool-use 循环：用户输入 → LLM 流式响应 → 工具调用执行
→ 结果回传 → 继续生成，直到 LLM 不再请求工具调用。

支持 Ctrl+C 中断、单轮工具调用上限、UI 回调（UICallback Protocol 注入）。
所有 UI 回调方法为 async，通过 UICallback Protocol 定义，由 UI 层实现。

CX01: Lint retry, tool execution, and UI event emission extracted to services.
"""

from __future__ import annotations

import contextlib
from typing import TYPE_CHECKING, Any

import structlog
from aiolimiter import AsyncLimiter

from codepilot.agent.events import UIEventService, UICallback
from codepilot.agent.lint_retry import LintRetryService, MAX_LINT_RETRIES
from codepilot.agent.loop_detector import LoopDetector
from codepilot.agent.prompts import DEFAULT_SYSTEM_PROMPT
from codepilot.agent.rate_guard import (
    _LOOP_DETECTION_MSG,
    READONLY_TOOL_NAMES,
    ToolExecService,
)
from codepilot.agent.session_recorder import SessionRecorderService
from codepilot.agent.tool_executor import ToolExecutor
from codepilot.context.manager import ContextManager
from codepilot.providers.base import (
    BaseProvider,
    ToolCall,
)
from codepilot.tools.registry import (
    ApprovalProtocol,
    SandboxProtocol,
    ToolRegistry,
)

if TYPE_CHECKING:
    from codepilot.hooks.registry import HookRegistry
    from codepilot.repomap import RepoMapper
    from codepilot.session.manager import SessionManager

logger = structlog.get_logger(__name__)


class AgentLoop:
    """核心 Agent 循环。

    实现 agentic tool-use 循环：
    1. 用户输入加入上下文
    2. 调用 provider.chat 获取流式响应
    3. 累积文本与工具调用
    4. 若有工具调用：执行工具，结果回传，继续循环
    5. 若无工具调用：返回最终文本

    通过组合注入服务组件：
    - UIEventService: UI 事件发射
    - SessionRecorderService: 会话记录
    - LintRetryService: Lint 重试
    - ToolExecService: 工具执行与速率保护
    - ToolExecutor: 单工具执行
    """

    def __init__(
        self,
        provider: BaseProvider,
        context_manager: ContextManager,
        tool_registry: ToolRegistry,
        sandbox: SandboxProtocol | None = None,
        approval: ApprovalProtocol | None = None,
        ui_callback: UICallback | None = None,
        max_tool_calls_per_turn: int = 25,
        system_prompt: str = "",
        session_manager: SessionManager | None = None,
        hook_registry: HookRegistry | None = None,
        max_lint_retries: int = MAX_LINT_RETRIES,
        repo_mapper: RepoMapper | None = None,
        llm_limiter: AsyncLimiter | None = None,
        tool_limiter: AsyncLimiter | None = None,
    ) -> None:
        self.provider = provider
        self.context_manager = context_manager
        self.tool_registry = tool_registry
        self.sandbox = sandbox
        self.approval = approval
        self.max_tool_calls_per_turn = max_tool_calls_per_turn
        self.system_prompt = system_prompt or DEFAULT_SYSTEM_PROMPT
        self._session_manager = session_manager
        self.hook_registry = hook_registry
        self.max_lint_retries = max_lint_retries
        self.repo_mapper = repo_mapper
        # 速率限制器
        self._llm_limiter = llm_limiter
        self._tool_limiter = tool_limiter
        self._cancelled = False
        self._loop_detector = LoopDetector()
        # 当前轮生效的系统提示（可能含 RepoMap 摘要）
        self._effective_system_prompt: str = self.system_prompt

        # ---- 组合注入服务组件 ----
        self._ui_events = UIEventService(ui_callback)
        self._session_recorder = SessionRecorderService(session_manager)
        self._tool_executor = ToolExecutor(tool_registry, sandbox, approval)

        self._lint_retry = LintRetryService(
            provider=provider,
            context_manager=context_manager,
            hook_registry=hook_registry,
            max_lint_retries=max_lint_retries,
            ui_events=self._ui_events,
            session_recorder=self._session_recorder,
            tool_executor=self._tool_executor,
            is_cancelled=self._is_cancelled,
            get_tools_format=self._get_tools_format,
        )

        self._tool_exec = ToolExecService(
            provider=provider,
            context_manager=context_manager,
            tool_executor=self._tool_executor,
            max_tool_calls_per_turn=max_tool_calls_per_turn,
            is_cancelled=self._is_cancelled,
            loop_detector=self._loop_detector,
            ui_events=self._ui_events,
            session_recorder=self._session_recorder,
            lint_retry=self._lint_retry,
            tool_limiter=tool_limiter,
        )

        # 打破循环依赖：LintRetryService 需要 ToolExecService
        self._lint_retry.set_tool_exec(self._tool_exec)

        logger.debug(
            "AgentLoop 已初始化",
            max_tool_calls=max_tool_calls_per_turn,
            has_callback=ui_callback is not None,
            has_session=session_manager is not None,
            has_hooks=hook_registry is not None,
            max_lint_retries=max_lint_retries,
            has_repo_mapper=repo_mapper is not None,
        )

    def _is_cancelled(self) -> bool:
        """返回中断标志。"""
        return self._cancelled

    @property
    def ui_callback(self) -> UICallback | None:
        """UI 回调对象（由 UIEventService 持有，支持构造后重新赋值）。"""
        return self._ui_events.ui_callback

    @ui_callback.setter
    def ui_callback(self, value: UICallback | None) -> None:
        self._ui_events.ui_callback = value

    @property
    def session_manager(self) -> SessionManager | None:
        return self._session_manager

    @session_manager.setter
    def session_manager(self, value: SessionManager | None) -> None:
        self._session_manager = value
        self._session_recorder._session_manager = value

    async def run(self, user_input: str) -> str:
        """处理一次用户输入，返回 assistant 最终文本回复。"""
        self._cancelled = False
        try:
            return await self._run_loop(user_input)
        finally:
            await self._ui_events.emit_turn_end()
            await self._session_recorder.save_session()

    async def _run_loop(self, user_input: str) -> str:
        """实际循环逻辑。"""
        await self.context_manager.add_message("user", user_input)
        self._session_recorder.record_message("user", user_input)
        logger.info("开始处理用户输入", input_length=len(user_input))

        self._effective_system_prompt = self._build_effective_system_prompt(user_input)
        self._tool_exec.effective_system_prompt = self._effective_system_prompt

        tools = self._get_tools_format()
        tool_call_count = 0
        final_text = ""

        while True:
            if self._cancelled:
                logger.info("Agent 循环被中断")
                return final_text

            self._tool_exec.loop_detected = False

            context_result = await self._prepare_context()
            if isinstance(context_result, str):
                return final_text + context_result if final_text else context_result
            context = context_result

            call_result = await self._tool_exec.call_provider(context, tools)

            if call_result.error_msg is not None:
                return (
                    final_text + call_result.error_msg
                    if final_text
                    else call_result.error_msg
                )

            if call_result.stop_reason.startswith("error"):
                error_msg = f"[LLM 调用失败: {call_result.stop_reason}]"
                logger.error("Provider 返回错误", stop_reason=call_result.stop_reason)
                await self._ui_events.emit_error(error_msg)
                return final_text + error_msg if final_text else error_msg

            await self._process_response(
                call_result.accumulated_text,
                call_result.accumulated_thinking,
                call_result.tool_calls,
            )

            if call_result.accumulated_text:
                final_text = call_result.accumulated_text

            if call_result.tool_calls:
                exec_result = await self._tool_exec.execute_tools(
                    call_result.tool_calls, tool_call_count
                )
                if exec_result.early_return is not None:
                    return final_text + exec_result.early_return
                tool_call_count = exec_result.tool_call_count
                continue

            break

        logger.info("Agent 循环完成", tool_calls=tool_call_count)
        return final_text

    async def _prepare_context(self) -> list[dict[str, Any]] | str:
        """准备当前上下文，含可选的速率限制节流。"""
        limiter_ctx = self._llm_limiter or contextlib.nullcontext()
        async with limiter_ctx:
            return await self.context_manager.get_context()

    async def _process_response(
        self,
        accumulated_text: str,
        accumulated_thinking: str,
        tool_calls: list[ToolCall],
    ) -> None:
        """将 assistant 消息加入 context_manager，记录 session。"""
        assistant_msg = self.provider.format_assistant_message(
            accumulated_text, tool_calls
        )
        await self.context_manager.add_message("assistant", assistant_msg)
        if accumulated_text:
            self._session_recorder.record_message("assistant", accumulated_text)
        elif tool_calls:
            tool_summary = ", ".join(
                f"{tc.name}({', '.join(f'{k}={str(v)[:30]}' for k, v in tc.arguments.items())})"  # noqa: E501
                for tc in tool_calls
            )
            self._session_recorder.record_message(
                "assistant", f"[调用工具: {tool_summary}]"
            )

        if accumulated_thinking and self.session_manager is not None:
            try:
                self.session_manager.add_thinking(accumulated_thinking)
            except Exception as e:
                logger.warning("session 记录 thinking 失败", error=str(e))

    def _build_effective_system_prompt(self, user_input: str) -> str:
        """构造当前轮生效的系统提示。"""
        if self.repo_mapper is None:
            return self.system_prompt
        try:
            map_text = self.repo_mapper.build_for_query(user_input)
        except Exception as e:
            logger.warning("RepoMap 生成失败", error=str(e))
            return self.system_prompt
        if not map_text:
            return self.system_prompt
        return f"{self.system_prompt}\n\n## 当前仓库结构摘要\n{map_text}"

    def cancel(self) -> None:
        """中断当前 LLM 调用。"""
        self._cancelled = True
        logger.info("收到中断请求")

    def _get_tools_format(self) -> list[dict[str, Any]]:
        """返回当前 provider 原生格式的工具定义。"""
        return self.provider.native_tools(self.tool_registry)

    def _get_tool_result_role(self) -> str:
        """返回当前 provider 工具结果消息的角色。"""
        return self.provider.tool_result_role

    # ========================================================================
    # 向后兼容：委托到服务组件（供测试与外部调用）
    # ========================================================================

    async def _save_session(self) -> None:
        await self._session_recorder.save_session()

    def _record_session_message(self, role: str, content: str) -> None:
        self._session_recorder.record_message(role, content)

    def _record_tool_call(
        self,
        name: str,
        arguments: dict[str, Any],
        result: str,
        duration_ms: int,
    ) -> None:
        self._session_recorder.record_tool_call(
            name, arguments, result, duration_ms
        )

    async def _emit_text_delta(self, text: str) -> None:
        await self._ui_events.emit_text_delta(text)

    async def _emit_thinking_delta(self, text: str) -> None:
        await self._ui_events.emit_thinking_delta(text)

    async def _emit_usage(self, input_tokens: int, output_tokens: int) -> None:
        await self._ui_events.emit_usage(input_tokens, output_tokens)

    async def _emit_error(self, error: str) -> None:
        await self._ui_events.emit_error(error)

    async def _emit_tool_call(
        self, name: str, arguments: dict[str, Any]
    ) -> None:
        await self._ui_events.emit_tool_call(name, arguments)

    async def _emit_tool_result(
        self, name: str, result: str, success: bool
    ) -> None:
        await self._ui_events.emit_tool_result(name, result, success)

    async def _emit_turn_end(self) -> None:
        await self._ui_events.emit_turn_end()

    async def _call_provider(
        self, context: list[dict[str, Any]], tools: list[dict[str, Any]]
    ) -> Any:
        return await self._tool_exec.call_provider(context, tools)

    async def _execute_tools(self, tool_calls: list[ToolCall], tool_call_count: int) -> Any:
        return await self._tool_exec.execute_tools(tool_calls, tool_call_count)

    async def _execute_tool(self, tool_call: ToolCall) -> Any:
        return await self._tool_exec.execute_tool(tool_call)

    async def _handle_lint_retry(self, tc: ToolCall, result: str) -> str:
        return await self._lint_retry.handle_lint_retry(tc, result)

    async def _call_llm_for_retry(self, original_tool_call: ToolCall) -> Any:
        return await self._lint_retry._call_llm_for_retry(original_tool_call)

    async def _emit_event(self, fn: Any, *args: Any, **kwargs: Any) -> None:
        """向后兼容：通用事件发射方法。"""
        if self._ui_events.ui_callback is None:
            return
        try:
            await fn(*args, **kwargs)
        except Exception:
            logger.exception("UI 事件发射失败")


__all__ = [
    "AgentLoop",
    "LoopDetector",
    "UICallback",
    "DEFAULT_SYSTEM_PROMPT",
    "MAX_LINT_RETRIES",
    "READONLY_TOOL_NAMES",
    "_LOOP_DETECTION_MSG",
]