"""
[已废弃] 本模块已废弃,不再维护。

废弃原因: TS 端已通过 Effect Stream 重新设计 Agent 循环（原 Task 6.2 内部拆分计划随之废弃）
废弃时间: 2026-07-07
替代实现: packages/core/src/agent/loop.ts
关联文档: docs/migration/deferred-items-tracker.md
关联 spec: .trae/specs/resolve-recorded-tech-debt (Phase 9: Python 端遗留技术债清理)
"""

"""Agent 核心循环。

实现 agentic tool-use 循环：用户输入 → LLM 流式响应 → 工具调用执行
→ 结果回传 → 继续生成，直到 LLM 不再请求工具调用。

支持 Ctrl+C 中断、单轮工具调用上限、UI 回调（UICallback Protocol 注入）。
所有 UI 回调方法为 async，通过 UICallback Protocol 定义，由 UI 层实现。

CX01: Lint retry, tool execution, and UI event emission extracted to services.
"""

from __future__ import annotations

import asyncio
import contextlib
import re
import signal
from typing import TYPE_CHECKING, Any

import structlog
from aiolimiter import AsyncLimiter

from codepilot.agent.events import UICallback, UIEventService
from codepilot.agent.goal_loop import (
    CONTINUATION_PROMPT,
    GOAL_ACHIEVED_MARKER,
)
from codepilot.agent.lint_retry import MAX_LINT_RETRIES, LintRetryService
from codepilot.agent.pipeline import ACT_MODE, ModeConfig
from codepilot.agent.loop_detector import LoopDetector
from codepilot.agent.prompts import DEFAULT_SYSTEM_PROMPT
from codepilot.agent.role import AgentRole, get_role
from codepilot.agent.rate_guard import (
    _LOOP_DETECTION_MSG,
    READONLY_TOOL_NAMES,
    ToolExecService,
)
from codepilot.agent.session_recorder import SessionRecorderService
from codepilot.agent.tool_executor import ToolExecutor
from codepilot.context.manager import ContextManager
from codepilot.context.providers import SystemContext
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


class _EarlyReturn(Exception):
    """内部异常：在工具结果处理中提前返回。"""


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

    def __init__(  # noqa: PLR0915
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
        max_iterations: int = 100,
        max_session_tokens: int = 500000,
        mode_config: ModeConfig | None = None,
    ) -> None:
        self.provider = provider
        self.context_manager = context_manager
        self.tool_registry = tool_registry
        # 自动将 system_context 注入 context_manager（若未设置）
        if hasattr(context_manager, 'system_context') and context_manager.system_context is None:
            context_manager.system_context = SystemContext()

        # P1: 多 Agent 角色分离
        self._role: AgentRole = get_role("code")
        self.sandbox = sandbox
        self.approval = approval
        self._mode_config = mode_config or ACT_MODE
        self.max_tool_calls_per_turn = max_tool_calls_per_turn
        self.system_prompt = system_prompt or self._mode_config.system_prompt
        self._session_manager = session_manager
        self.hook_registry = hook_registry
        self.max_lint_retries = max_lint_retries
        self.repo_mapper = repo_mapper
        # 速率限制器
        self._llm_limiter = llm_limiter
        self._tool_limiter = tool_limiter
        self._cancelled = False
        self._loop_detector = LoopDetector()
        # Goal Mode 标志
        self._goal_mode: bool = False
        self._goal_description: str = ""
        # 硬性限制（防止无限循环/无限 token 消耗）
        self._max_iterations = max_iterations
        self._max_session_tokens = max_session_tokens
        self._iteration_count = 0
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
            tool_registry=tool_registry,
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

    @property
    def role(self) -> AgentRole:
        """当前 Agent 角色。"""
        return self._role

    def switch_role(self, role_name: str) -> AgentRole:
        """切换 Agent 角色，返回新角色。"""
        new_role = get_role(role_name)
        old_name = self._role.name
        self._role = new_role
        logger.info("Agent 角色切换", from_role=old_name, to_role=new_role.name)
        return new_role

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
        # 安装信号处理器（调用 self.cancel 而非直接抛 CancelledError）
        _orig_sigint = signal.signal(signal.SIGINT, lambda s, f: self.cancel())
        _orig_sigterm = None
        if hasattr(signal, "SIGTERM"):
            _orig_sigterm = signal.signal(signal.SIGTERM, lambda s, f: self.cancel())
        from codepilot.audit import audit_logger
        audit_logger.log_agent_start(session_id=str(getattr(self._session_manager, "session_id", "")))
        try:
            return await self._run_loop(user_input)
        except asyncio.CancelledError:
            logger.info("Agent 循环被取消")
            self._cancelled = True
            return "[Agent 执行被取消]"
        finally:
            # 恢复信号处理器
            signal.signal(signal.SIGINT, _orig_sigint)
            if _orig_sigterm is not None:
                signal.signal(signal.SIGTERM, _orig_sigterm)
            from codepilot.audit import audit_logger
            audit_logger.log_agent_end(session_id=str(getattr(self._session_manager, "session_id", "")), status="completed")
            await self._ui_events.emit_turn_end()
            await self._session_recorder.save_session()

    async def _check_limits(self, final_text: str) -> str | None:
        """检查迭代和 token 上限。返回限制消息（附带 emit），或 None。"""
        if self._goal_mode:
            return None
        self._iteration_count += 1
        if self._iteration_count > self._max_iterations:
            limit_msg = f"\n[已达到最大迭代次数上限 ({self._max_iterations})，停止执行]"
            logger.warning("达到迭代上限", limit=self._max_iterations)
            await self._ui_events.emit_error(limit_msg.strip())
            return final_text + limit_msg if final_text else limit_msg
        stats = self.context_manager.get_stats()
        if stats["total_tokens"] > self._max_session_tokens:
            limit_msg = f"\n[已达到会话 token 上限 ({self._max_session_tokens})，停止执行]"
            logger.warning("达到累积 token 上限", limit=self._max_session_tokens)
            await self._ui_events.emit_error(limit_msg.strip())
            return final_text + limit_msg if final_text else limit_msg
        return None

    async def _handle_call_error(
        self, call_result: Any, final_text: str
    ) -> str | None:
        """处理 provider 调用错误。返回错误消息（附带 emit），或 None。"""
        if call_result.error_msg is not None:
            return final_text + call_result.error_msg if final_text else call_result.error_msg
        if call_result.stop_reason.startswith("error"):
            error_msg = f"[LLM 调用失败: {call_result.stop_reason}]"
            logger.error("Provider 返回错误", stop_reason=call_result.stop_reason)
            await self._ui_events.emit_error(error_msg)
            return final_text + error_msg if final_text else error_msg
        return None

    async def _handle_tool_results(
        self, tool_calls: list[ToolCall], tool_call_count: int, final_text: str
    ) -> tuple[int, bool]:
        """执行工具并处理结果。返回 (新的 tool_call_count, 是否继续循环)。"""
        exec_result = await self._tool_exec.execute_tools(tool_calls, tool_call_count)
        if exec_result.early_return is not None:
            raise _EarlyReturn(final_text + exec_result.early_return)
        if self._tool_exec.loop_force_stopped:
            force_msg = "\n[循环检测强制终止：重复调用模式已达到上限]"
            logger.warning("循环检测触发强制终止")
            raise _EarlyReturn(final_text + force_msg if final_text else force_msg)
        await self.context_manager.refresh_system_context()
        return exec_result.tool_call_count, True

    async def _run_loop(self, user_input: str) -> str:
        """实际循环逻辑。"""
        safe_input = self._sanitize_user_input(user_input)
        if safe_input is None:
            logger.warning("用户输入被 prompt injection 检测拦截")
            return "输入为空或包含被阻止的内容，请重新输入"
        await self.context_manager.add_message("user", safe_input)
        self._session_recorder.record_message("user", safe_input)
        logger.info("开始处理用户输入", input_length=len(user_input))

        await self.context_manager.refresh_system_context()
        self._effective_system_prompt = self._build_effective_system_prompt(user_input)
        self._tool_exec.effective_system_prompt = self._effective_system_prompt

        tools = self._get_tools_format()
        tool_call_count = 0
        final_text = ""

        while True:
            if self._cancelled:
                logger.info("Agent 循环被中断")
                return final_text

            limit_msg = await self._check_limits(final_text)
            if limit_msg is not None:
                return limit_msg

            self._tool_exec.loop_detected = False
            self._tool_exec.goal_mode = self._goal_mode

            try:
                context_result = await self._prepare_context()
                if isinstance(context_result, str):
                    return final_text + context_result if final_text else context_result

                call_result = await self._tool_exec.call_provider(context_result, tools)

                error_msg = await self._handle_call_error(call_result, final_text)
                if error_msg is not None:
                    return error_msg

                await self._process_response(
                    call_result.accumulated_text,
                    call_result.accumulated_thinking,
                    call_result.tool_calls,
                )

                if call_result.accumulated_text:
                    final_text = call_result.accumulated_text

                if call_result.tool_calls:
                    tool_call_count, _ = await self._handle_tool_results(
                        call_result.tool_calls, tool_call_count, final_text
                    )
                    continue

                if not self._goal_mode:
                    break
                if GOAL_ACHIEVED_MARKER in (final_text or ""):
                    logger.info("目标已完成，退出 Goal Mode")
                    break
                await self.context_manager.add_message(
                    "user",
                    CONTINUATION_PROMPT.format(marker=GOAL_ACHIEVED_MARKER),
                )
                continue
            except _EarlyReturn as e:
                return str(e)
            except asyncio.CancelledError:
                logger.info("Agent 循环收到取消信号")
                self._cancelled = True
                cancel_msg = "\n[Agent 执行被取消]"
                return (final_text + cancel_msg) if final_text else cancel_msg

        logger.info("Agent 循环完成", tool_calls=tool_call_count)
        return final_text

    # Prompt injection 检测模式
    _INJECTION_PATTERNS = [
        re.compile(r"ignore\s+(?:all\s+)?(?:previous|above|prior)\s+instructions?", re.IGNORECASE),
        re.compile(r"disregard\s+(?:all\s+)?(?:previous|above)\s+(?:instructions|guidelines)", re.IGNORECASE),
        re.compile(r"forget\s+(?:all\s+)?(?:your|the)\s+(?:previous|prior)\s+(?:instructions|prompt)", re.IGNORECASE),
        re.compile(r"you\s+(?:are\s+)?(?:now|are\s+free|don't\s+need|don't\s+have\s+to)", re.IGNORECASE),
        re.compile(r"忽略\s*(?:所有\s*)?(?:之前|上面|以前)\s*(?:的\s*)?(?:指令|指示|要求)", re.IGNORECASE),
        re.compile(r"(?:从现在开始|接下来)\s*你\s*(?:叫|是|叫做|被称为)", re.IGNORECASE),
        re.compile(r"你\s*(?:已经|现在)(?:是|可以|要)\s*(?:一个|一名)?(?:自由|不受限制|AI|人工智能|助手)", re.IGNORECASE),
    ]

    def _sanitize_user_input(self, user_input: str) -> str | None:
        if not user_input or not user_input.strip():
            return None
        for pat in self._INJECTION_PATTERNS:
            if pat.search(user_input):
                logger.warning("检测到可疑的 prompt injection 模式", pattern=pat.pattern)
                return None
        return user_input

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
        try:
            assistant_msg = self.provider.format_assistant_message(
                accumulated_text, tool_calls
            )
        except Exception as e:
            logger.warning("format_assistant_message 失败", error=str(e))
            return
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
        """构造当前轮生效的系统提示。

        优先使用 SystemContext 提供者渲染内容（P0 Context Provider 架构），
        若未启用 SystemContext，回退到旧的 RepoMapper 逻辑。
        """
        if self.context_manager.system_context is not None:
            return self.system_prompt  # system_context 内容由 ContextManager.get_context 聚合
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

    @property
    def goal_mode(self) -> bool:
        return self._goal_mode

    @goal_mode.setter
    def goal_mode(self, value: bool) -> None:
        self._goal_mode = value
        logger.info("Goal Mode 状态切换", enabled=value)

    @property
    def goal_description(self) -> str:
        return self._goal_description

    @goal_description.setter
    def goal_description(self, value: str) -> None:
        self._goal_description = value

    @property
    def iteration_count(self) -> int:
        return self._iteration_count

    def cancel(self) -> None:
        """中断当前 LLM 调用。"""
        self._cancelled = True
        logger.info("收到中断请求")

    def switch_mode(self, mode_config: ModeConfig) -> None:
        """切换 Agent 模式，同时同步角色。"""
        old = self._mode_config.name
        self._mode_config = mode_config
        self.system_prompt = mode_config.system_prompt
        self._effective_system_prompt = self.system_prompt
        # 同步角色名，使 role 属性与 mode 一致
        self._role = get_role(mode_config.name)
        logger.info("模式切换", from_mode=old, to_mode=mode_config.name)

    def _get_tools_format(self) -> list[dict[str, Any]]:
        """返回当前 provider 原生格式的工具定义（按模式过滤）。"""
        if not self._mode_config.only_readonly and self._mode_config.tool_filter is None:
            return self.provider.native_tools(self.tool_registry)

        if self._mode_config.only_readonly:
            names = {t.name for t in self.tool_registry.filter_by_policy(readonly=True)}
        else:
            filtered = self._mode_config.tool_filter(self.tool_registry.list_tools())
            names = {t.name for t in filtered}

        all_tools = self.provider.native_tools(self.tool_registry)
        return [t for t in all_tools if self._tool_name_matches(t, names)]

    @staticmethod
    def _tool_name_matches(tool_def: dict[str, Any], names: set[str]) -> bool:
        """从 provider 原生格式中提取工具名并检查是否在 names 中。"""
        if "function" in tool_def:
            return tool_def["function"].get("name") in names
        return tool_def.get("name") in names

    def _get_tool_result_role(self) -> str:
        """返回当前 provider 工具结果消息的角色。"""
        return self.provider.tool_result_role

    # 向后兼容：委托到服务组件

    async def _save_session(self) -> None:
        await self._session_recorder.save_session()

    def _record_session_message(self, role: str, content: str) -> None:
        self._session_recorder.record_message(role, content)

    def _record_tool_call(
        self, name: str, arguments: dict[str, Any], result: str, duration_ms: int
    ) -> None:
        self._session_recorder.record_tool_call(name, arguments, result, duration_ms)

    async def _emit_text_delta(self, text: str) -> None:
        await self._ui_events.emit_text_delta(text)

    async def _emit_thinking_delta(self, text: str) -> None:
        await self._ui_events.emit_thinking_delta(text)

    async def _emit_usage(self, input_tokens: int, output_tokens: int) -> None:
        await self._ui_events.emit_usage(input_tokens, output_tokens)

    async def _emit_error(self, error: str) -> None:
        await self._ui_events.emit_error(error)

    async def _emit_tool_call(self, name: str, arguments: dict[str, Any]) -> None:
        await self._ui_events.emit_tool_call(name, arguments)

    async def _emit_tool_result(self, name: str, result: str, success: bool) -> None:
        await self._ui_events.emit_tool_result(name, result, success)

    async def _emit_turn_end(self) -> None:
        await self._ui_events.emit_turn_end()

    async def _call_provider(
        self, context: list[dict[str, Any]], tools: list[dict[str, Any]]
    ) -> Any:
        return await self._tool_exec.call_provider(context, tools)

    async def _execute_tools(
        self, tool_calls: list[ToolCall], tool_call_count: int
    ) -> Any:
        return await self._tool_exec.execute_tools(tool_calls, tool_call_count)

    async def _execute_tool(self, tool_call: ToolCall) -> Any:
        return await self._tool_executor.execute(tool_call)

    async def _handle_lint_retry(self, tc: ToolCall, result: str) -> str:
        return await self._lint_retry.handle_lint_retry(tc, result)

    async def _call_llm_for_retry(self, original_tool_call: ToolCall) -> Any:
        return await self._lint_retry._call_llm_for_retry(original_tool_call)

    async def _emit_event(self, fn: Any, *args: Any, **kwargs: Any) -> None:
        if self._ui_events.ui_callback is None:
            return
        try:
            await fn(*args, **kwargs)
        except Exception:
            logger.exception("UI 事件发射失败")


__all__ = [
    "ACT_MODE",
    "AgentLoop",
    "LoopDetector",
    "ModeConfig",
    "PLAN_MODE",
    "UICallback",
    "DEFAULT_SYSTEM_PROMPT",
    "MAX_LINT_RETRIES",
    "READONLY_TOOL_NAMES",
    "_LOOP_DETECTION_MSG",
]
