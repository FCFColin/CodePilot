"""Agent 管道 — 核心循环的 Pipeline 实现。

将 AgentLoop._run_loop 提取为独立的 Pipeline 类，
使循环逻辑可独立测试和推理。
"""

from __future__ import annotations

import contextlib
import re
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any, Callable

import structlog

from codepilot.agent.prompts import ASK_SYSTEM_PROMPT, DEFAULT_SYSTEM_PROMPT, PLAN_SYSTEM_PROMPT

if TYPE_CHECKING:
    from codepilot.agent.lint_retry import LintRetryService
    from codepilot.agent.rate_guard import ToolExecService
    from codepilot.agent.session_recorder import SessionRecorderService
    from codepilot.agent.events import UIEventService
    from codepilot.context.manager import ContextManager
    from codepilot.providers.base import BaseProvider, ToolCall
    from codepilot.repomap import RepoMapper
    from codepilot.session.manager import SessionManager
    from aiolimiter import AsyncLimiter

logger = structlog.get_logger(__name__)


@dataclass
class ModeConfig:
    """模式配置。决定 Agent 的行为：可用工具集、system prompt 等。

    Attributes:
        name: 模式名（如 "act"、"plan"）。
        system_prompt: 模式专属 system prompt。
        tool_filter: 工具过滤函数。None 表示全部可用。
            readonly=True 筛选只读工具；其他逻辑可自定义。
        only_readonly: 快捷设置：True 等价于 tool_filter 只返回只读工具。
        max_tool_calls_per_turn: 单轮最大工具调用次数。
    """

    name: str = "act"
    system_prompt: str = DEFAULT_SYSTEM_PROMPT
    tool_filter: Callable[[list], list] | None = None
    only_readonly: bool = False
    max_tool_calls_per_turn: int = 25


# 预定义模式
ACT_MODE = ModeConfig(
    name="code",
    system_prompt=DEFAULT_SYSTEM_PROMPT,
    only_readonly=False,
)

PLAN_MODE = ModeConfig(
    name="plan",
    system_prompt=PLAN_SYSTEM_PROMPT,
    only_readonly=True,
    max_tool_calls_per_turn=5,
)

ASK_MODE = ModeConfig(
    name="ask",
    system_prompt=ASK_SYSTEM_PROMPT,
    only_readonly=True,
    max_tool_calls_per_turn=10,
)


# Prompt injection detection patterns
_INJECTION_PATTERNS = [
    re.compile(r"ignore\s+(?:all\s+)?(?:previous|above|prior)\s+instructions?", re.IGNORECASE),
    re.compile(r"disregard\s+(?:all\s+)?(?:previous|above)\s+(?:instructions|guidelines)", re.IGNORECASE),
    re.compile(r"forget\s+(?:all\s+)?(?:your|the)\s+(?:previous|prior)\s+(?:instructions|prompt)", re.IGNORECASE),
    re.compile(r"you\s+(?:are\s+)?(?:now|are\s+free|don't\s+need|don't\s+have\s+to)", re.IGNORECASE),
    re.compile(r"忽略\s*(?:所有\s*)?(?:之前|上面|以前)\s*(?:的\s*)?(?:指令|指示|要求)", re.IGNORECASE),
    re.compile(r"(?:从现在开始|接下来)\s*你\s*(?:叫|是|叫做|被称为)", re.IGNORECASE),
    re.compile(r"你\s*(?:已经|现在)(?:是|可以|要)\s*(?:一个|一名)?(?:自由|不受限制|AI|人工智能|助手)", re.IGNORECASE),
]


class UserInputSanitizer:
    """用户输入消毒：检测 prompt injection 模式。"""

    @staticmethod
    def sanitize(user_input: str) -> str | None:
        if not user_input or not user_input.strip():
            return None
        for pat in _INJECTION_PATTERNS:
            if pat.search(user_input):
                logger.warning("检测到可疑的 prompt injection 模式", pattern=pat.pattern)
                return None
        return user_input


class SystemPromptBuilder:
    """系统提示构造器：可选注入 RepoMap 摘要。"""

    def __init__(self, base_prompt: str = "", repo_mapper: Any = None) -> None:
        self._base_prompt = base_prompt or DEFAULT_SYSTEM_PROMPT
        self._repo_mapper = repo_mapper

    def build(self, user_input: str) -> str:
        if self._repo_mapper is None:
            return self._base_prompt
        try:
            map_text = self._repo_mapper.build_for_query(user_input)
        except Exception as e:
            logger.warning("RepoMap 生成失败", error=str(e))
            return self._base_prompt
        if not map_text:
            return self._base_prompt
        return f"{self._base_prompt}\n\n## 当前仓库结构摘要\n{map_text}"


class AgentPipeline:
    """Agent 核心管道，负责一次用户输入的处理循环。

    职责：编排上下文准备 → LLM 调用 → 工具执行 → 继续或结束。
    """

    def __init__(
        self,
        tool_exec: ToolExecService,
        context_manager: ContextManager,
        ui_events: UIEventService,
        session_recorder: SessionRecorderService,
        session_manager: SessionManager | None = None,
        llm_limiter: AsyncLimiter | None = None,
        max_iterations: int = 100,
        max_session_tokens: int = 500000,
    ) -> None:
        self._tool_exec = tool_exec
        self._context_manager = context_manager
        self._ui_events = ui_events
        self._session_recorder = session_recorder
        self._session_manager = session_manager
        self._llm_limiter = llm_limiter
        self._max_iterations = max_iterations
        self._max_session_tokens = max_session_tokens
        self._input_sanitizer = UserInputSanitizer()
        self._cancelled = False
        self._iteration_count = 0

    def cancel(self) -> None:
        self._cancelled = True

    @property
    def is_cancelled(self) -> bool:
        return self._cancelled

    async def run(
        self,
        user_input: str,
        tools: list[dict[str, Any]],
        effective_system_prompt: str,
        provider: BaseProvider,
    ) -> str:
        """执行一次用户输入的完整处理循环。"""
        safe_input = self._input_sanitizer.sanitize(user_input)
        if safe_input is None:
            logger.warning("用户输入被 prompt injection 检测拦截")
            return ""
        await self._context_manager.add_message("user", safe_input)
        self._session_recorder.record_message("user", safe_input)
        logger.info("开始处理用户输入", input_length=len(user_input))

        self._tool_exec.effective_system_prompt = effective_system_prompt
        self._cancelled = False
        self._iteration_count = 0
        tool_call_count = 0
        final_text = ""

        while True:
            if self._cancelled:
                logger.info("Agent 循环被中断")
                return final_text

            self._iteration_count += 1
            if self._iteration_count > self._max_iterations:
                limit_msg = f"\n[已达到最大迭代次数上限 ({self._max_iterations})，停止执行]"
                logger.warning("达到迭代上限", limit=self._max_iterations)
                await self._ui_events.emit_error(limit_msg.strip())
                return final_text + limit_msg if final_text else limit_msg

            stats = self._context_manager.get_stats()
            if stats["total_tokens"] > self._max_session_tokens:
                limit_msg = f"\n[已达到会话 token 上限 ({self._max_session_tokens})，停止执行]"
                logger.warning("达到累积 token 上限", limit=self._max_session_tokens)
                await self._ui_events.emit_error(limit_msg.strip())
                return final_text + limit_msg if final_text else limit_msg

            self._tool_exec.loop_detected = False

            context = await self._prepare_context()
            if isinstance(context, str):
                return final_text + context if final_text else context

            call_result = await self._tool_exec.call_provider(context, tools)

            if call_result.error_msg is not None:
                return final_text + call_result.error_msg if final_text else call_result.error_msg

            if call_result.stop_reason.startswith("error"):
                error_msg = f"[LLM 调用失败: {call_result.stop_reason}]"
                logger.error("Provider 返回错误", stop_reason=call_result.stop_reason)
                await self._ui_events.emit_error(error_msg)
                return final_text + error_msg if final_text else error_msg

            await self._process_response(call_result, provider)

            if call_result.accumulated_text:
                final_text = call_result.accumulated_text

            if call_result.tool_calls:
                exec_result = await self._tool_exec.execute_tools(call_result.tool_calls, tool_call_count)
                if exec_result.early_return is not None:
                    return final_text + exec_result.early_return
                if self._tool_exec.loop_force_stopped:
                    force_msg = "\n[循环检测强制终止：重复调用模式已达到上限]"
                    logger.warning("循环检测触发强制终止")
                    return final_text + force_msg if final_text else force_msg
                tool_call_count = exec_result.tool_call_count
                continue

            break

        logger.info("Agent 循环完成", tool_calls=tool_call_count)
        return final_text

    async def _prepare_context(self) -> list[dict[str, Any]] | str:
        limiter_ctx = self._llm_limiter or contextlib.nullcontext()
        async with limiter_ctx:
            return await self._context_manager.get_context()

    async def _process_response(
        self,
        call_result: Any,
        provider: BaseProvider,
    ) -> None:
        accumulated_text = call_result.accumulated_text
        accumulated_thinking = call_result.accumulated_thinking
        tool_calls = call_result.tool_calls

        assistant_msg = provider.format_assistant_message(accumulated_text, tool_calls)
        await self._context_manager.add_message("assistant", assistant_msg)
        if accumulated_text:
            self._session_recorder.record_message("assistant", accumulated_text)
        elif tool_calls:
            tool_summary = ", ".join(
                f"{tc.name}({', '.join(f'{k}={str(v)[:30]}' for k, v in tc.arguments.items())})"
                for tc in tool_calls
            )
            self._session_recorder.record_message("assistant", f"[调用工具: {tool_summary}]")

        if accumulated_thinking and self._session_manager is not None:
            try:
                self._session_manager.add_thinking(accumulated_thinking)
            except Exception as e:
                logger.warning("session 记录 thinking 失败", error=str(e))


__all__ = [
    "AgentPipeline",
    "UserInputSanitizer",
    "SystemPromptBuilder",
    "ModeConfig",
    "ACT_MODE",
    "PLAN_MODE",
    "ASK_MODE",
    "_INJECTION_PATTERNS",
]
