"""Agent 核心循环。

实现 agentic tool-use 循环：用户输入 → LLM 流式响应 → 工具调用执行
→ 结果回传 → 继续生成，直到 LLM 不再请求工具调用。

支持 Ctrl+C 中断、单轮工具调用上限、UI 回调（UICallback Protocol 注入）。
所有 UI 回调方法为 async，通过 UICallback Protocol 定义，由 Phase 7 的 UI 层实现。
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import time
from collections import deque
from typing import TYPE_CHECKING, Any, Protocol, cast, runtime_checkable

import structlog

from codepilot.context.manager import ContextManager
from codepilot.exceptions import ProviderError
from codepilot.metrics import (
    COST_TOTAL,
    LLM_ERRORS_TOTAL,
    LLM_REQUEST_DURATION,
    LLM_TOKENS_TOTAL,
    TOOL_CALLS_TOTAL,
    TOOL_DURATION,
)
from codepilot.providers.anthropic import AnthropicProvider
from codepilot.providers.base import (
    BaseProvider,
    Done,
    Message,
    TextDelta,
    ThinkingDelta,
    ToolCall,
    Usage,
)
from codepilot.rate_limiter import llm_rate_limiter, tool_rate_limiter
from codepilot.telemetry import _inject_trace_id, get_tracer
from codepilot.tools.registry import (
    ApprovalProtocol,
    SandboxProtocol,
    ToolRegistry,
    ToolResult,
)

if TYPE_CHECKING:
    from codepilot.hooks.registry import HookRegistry
    from codepilot.repomap import RepoMapper
    from codepilot.session.manager import SessionManager

logger = structlog.get_logger(__name__)


# 单轮内 lint 重试上限（避免无限循环）
MAX_LINT_RETRIES = 3

# 只读工具名集合：这些工具不修改文件系统，可安全并发执行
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


class LoopDetector:
    """基于滚动哈希窗口的循环检测器，替代 difflib.SequenceMatcher。"""

    def __init__(self, window_size: int = 5, max_repeats: int = 3):
        self.window_size = window_size
        self.max_repeats = max_repeats
        self._call_hashes: deque[str] = deque(maxlen=window_size * max_repeats)

    def record_call(self, tool_name: str, arguments: dict[str, Any]) -> bool:
        """记录工具调用，返回 True 表示检测到循环。"""
        canonical = f"{tool_name}:{json.dumps(arguments, sort_keys=True)}"
        call_hash = hashlib.blake2b(canonical.encode(), digest_size=16).hexdigest()
        self._call_hashes.append(call_hash)

        # 检查最近 window_size 个调用中是否有 max_repeats 个相同的
        recent = list(self._call_hashes)[-self.window_size * self.max_repeats :]
        hash_counts: dict[str, int] = {}
        for h in recent:
            hash_counts[h] = hash_counts.get(h, 0) + 1
            if hash_counts[h] >= self.max_repeats:
                return True
        return False

    def reset(self) -> None:
        """重置检测器状态。"""
        self._call_hashes.clear()


# ============================================================================
# 默认系统提示词（PRD 第九节，完整复制）
# ============================================================================

DEFAULT_SYSTEM_PROMPT = """\
You are CodePilot, an expert AI coding assistant operating in a terminal \
environment.

## Your Capabilities
You have access to the following tools to help users with coding tasks:
- read_file: Read file contents
- write_file: Create or overwrite files
- edit_file: Make targeted edits using search/replace
- list_files: List directory contents
- shell_exec: Execute terminal commands
- search_code: Search for patterns in code
- get_context: Check current context window usage

## Guidelines
1. ALWAYS use tools to inspect the codebase before making changes. Read \
relevant files first.
2. When editing files, prefer edit_file (surgical changes) over write_file \
(full replacement) for existing files.
3. After making changes, verify them by reading the file back or running tests.
4. When running commands, explain what the command does before executing.
5. If a tool call fails or is blocked by security, acknowledge it and try an \
alternative approach.
6. Keep your responses concise and focused on the task.
7. When creating new files, always show the full content in write_file.
8. For complex tasks, break them down into steps and execute them one by one.

## Constraints
- You can ONLY access files within the designated workspace directory.
- Some operations require user approval before execution.
- Destructive commands (rm -rf, etc.) may be blocked by security policy.
- If you encounter a security restriction, do NOT try to bypass it.

## Response Style
- Be direct and actionable
- Use markdown formatting in explanations
- Show code changes clearly
- Provide brief explanations of what you're doing and why
"""


# ============================================================================
# 工具结果消息角色（不同 provider 要求的角色不同）
# ============================================================================

# DeepSeek/OpenAI 格式：工具结果消息角色为 "tool"
_TOOL_RESULT_ROLE_OPENAI = "tool"
# Anthropic 格式：工具结果消息角色为 "user"（content 为 tool_result blocks）
_TOOL_RESULT_ROLE_ANTHROPIC = "user"


# ============================================================================
# UICallback Protocol
# ============================================================================


@runtime_checkable
class UICallback(Protocol):
    """UI 回调协议，由 Phase 7 的 UI 层实现。

    所有方法为 async，AgentLoop 在对应事件发生时调用。
    实现方应确保方法不抛出异常（AgentLoop 也会包裹 try/except 保护循环）。
    """

    async def on_text_delta(self, text: str) -> None:
        """流式文本片段。"""
        ...

    async def on_thinking_delta(self, text: str) -> None:
        """思考过程片段。"""
        ...

    async def on_tool_call(self, name: str, arguments: dict[str, Any]) -> None:
        """工具调用开始。"""
        ...

    async def on_tool_result(self, name: str, result: str, success: bool) -> None:
        """工具执行结果，success 为 False 表示工具返回错误。"""
        ...

    async def on_usage(self, input_tokens: int, output_tokens: int) -> None:
        """token 用量。"""
        ...

    async def on_error(self, error: str) -> None:
        """错误通知。"""
        ...

    async def on_turn_end(self) -> None:
        """单次 run 调用结束（无论正常/中断/错误）。"""
        ...


# ============================================================================
# AgentLoop 核心循环
# ============================================================================


class _ProviderCallResult:
    """_call_provider 的返回值。"""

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


class _ToolExecResult:
    """_execute_tools 的返回值。"""

    __slots__ = ("tool_call_count", "early_return")

    def __init__(
        self,
        tool_call_count: int,
        early_return: str | None,
    ) -> None:
        self.tool_call_count = tool_call_count
        self.early_return = early_return


class AgentLoop:
    """核心 Agent 循环。

    实现 agentic tool-use 循环：
    1. 用户输入加入上下文
    2. 调用 provider.chat 获取流式响应
    3. 累积文本与工具调用
    4. 若有工具调用：执行工具，结果回传，继续循环
    5. 若无工具调用：返回最终文本

    Attributes:
        provider: LLM 后端（DeepSeek/Anthropic）。
        context_manager: 上下文管理器，维护对话历史。
        tool_registry: 工具注册表。
        sandbox: 可选的沙箱校验器。
        approval: 可选的审批管理器。
        ui_callback: 可选的 UI 回调对象（Phase 7 注入）。
        max_tool_calls_per_turn: 单轮最大工具调用次数。
        system_prompt: 系统提示词。
        _cancelled: Ctrl+C 中断标志。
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
    ) -> None:
        self.provider = provider
        self.context_manager = context_manager
        self.tool_registry = tool_registry
        self.sandbox = sandbox
        self.approval = approval
        self.ui_callback = ui_callback
        self.max_tool_calls_per_turn = max_tool_calls_per_turn
        self.system_prompt = system_prompt or DEFAULT_SYSTEM_PROMPT
        self.session_manager = session_manager
        self.hook_registry = hook_registry
        self.max_lint_retries = max_lint_retries
        self.repo_mapper = repo_mapper
        self._cancelled = False
        self._loop_detector = LoopDetector()
        self._loop_detected: bool = False
        # 当前轮生效的系统提示（可能含 RepoMap 摘要）
        self._effective_system_prompt: str = self.system_prompt
        logger.debug(
            "AgentLoop 已初始化",
            max_tool_calls=max_tool_calls_per_turn,
            has_callback=ui_callback is not None,
            has_session=session_manager is not None,
            has_hooks=hook_registry is not None,
            max_lint_retries=max_lint_retries,
            has_repo_mapper=repo_mapper is not None,
        )

    async def run(self, user_input: str) -> str:
        """处理一次用户输入，返回 assistant 最终文本回复。

        实现 agentic tool-use 循环：
        1. 将用户输入加入 context_manager
        2. while True:
            a. context = await context_manager.get_context()
            b. 调用 provider.chat(context, tools, system_prompt, stream=True)
            c. 流式处理 AgentEvent
            d. 将 assistant 消息（文本 + tool_calls）加入 context_manager
            e. 若有 tool_calls：执行工具，结果回传，continue
            f. 若无 tool_calls：break，返回累积文本

        Args:
            user_input: 用户输入文本。

        Returns:
            assistant 最终文本回复。被中断时返回已累积的文本。
        """
        self._cancelled = False
        tracer = get_tracer("agent")
        with tracer.start_as_current_span(
            "agent.run", attributes={"input_length": len(user_input)}
        ) as span:
            _inject_trace_id(span)
            try:
                return await self._run_loop(user_input)
            finally:
                # 无论正常结束、中断还是异常，都通知 UI 回调
                await self._emit_turn_end()
                # 保存会话记录（静默失败，不影响主流程）
                self._save_session()

    def _save_session(self) -> None:
        """保存会话记录到存储（静默失败）。"""
        if self.session_manager is None:
            return
        try:
            self.session_manager.save()
        except Exception as e:
            logger.warning("会话保存失败", error=str(e))

    def _record_session_message(self, role: str, content: str) -> None:
        """记录消息到 session（静默失败）。"""
        if self.session_manager is None:
            return
        try:
            self.session_manager.add_message(role, content)
        except Exception as e:
            logger.warning("session 记录消息失败", error=str(e))

    def _record_tool_call(
        self,
        name: str,
        arguments: dict[str, Any],
        result: str,
        duration_ms: int,
    ) -> None:
        """记录工具调用到 session（静默失败）。"""
        if self.session_manager is None:
            return
        try:
            self.session_manager.record_tool_call(
                tool_name=name,
                arguments=arguments,
                result=result,
                duration_ms=duration_ms,
            )
        except Exception as e:
            logger.warning("session 记录工具调用失败", error=str(e))

    async def _run_loop(self, user_input: str) -> str:
        """实际循环逻辑（由 run 调用，run 负责 finally 中的 on_turn_end）。"""
        # 1. 将用户输入加入 context_manager
        await self.context_manager.add_message("user", user_input)
        self._record_session_message("user", user_input)
        logger.info("开始处理用户输入", input_length=len(user_input))

        # 1.5 生成 RepoMap 摘要并追加到系统提示（可选）
        self._effective_system_prompt = self._build_effective_system_prompt(user_input)

        # 获取工具定义（provider 原生格式）
        tools = self._get_tools_format()

        # 本轮累计工具调用次数
        tool_call_count = 0
        # 累积的最终文本（最后一次无工具调用的回复）
        final_text = ""

        # 2. agentic tool-use 循环
        while True:
            # 检查中断
            if self._cancelled:
                logger.info("Agent 循环被中断")
                return final_text

            # 重置循环检测标志
            self._loop_detected = False

            # a. 准备上下文（含速率限制检查）
            context_result = await self._prepare_context()
            if isinstance(context_result, str):
                # 速率限制触发，返回错误消息
                return final_text + context_result if final_text else context_result
            context = context_result

            # b. 调用 provider.chat，c. 流式处理 AgentEvent
            call_result = await self._call_provider(context, tools)

            # ProviderError 导致提前返回
            if call_result.error_msg is not None:
                return (
                    final_text + call_result.error_msg
                    if final_text
                    else call_result.error_msg
                )

            # stop_reason 错误导致提前返回
            if call_result.stop_reason.startswith("error"):
                provider_name = type(self.provider).__name__
                model_name = getattr(self.provider, "model", "unknown")
                error_msg = f"[LLM 调用失败: {call_result.stop_reason}]"
                logger.error("Provider 返回错误", stop_reason=call_result.stop_reason)
                LLM_ERRORS_TOTAL.labels(provider=provider_name, model=model_name).inc()
                await self._emit_error(error_msg)
                return final_text + error_msg if final_text else error_msg

            # d. 将 assistant 消息加入 context_manager，记录 session
            await self._process_response(
                call_result.accumulated_text,
                call_result.accumulated_thinking,
                call_result.tool_calls,
            )

            # 保存当前文本作为可能的最终回复
            if call_result.accumulated_text:
                final_text = call_result.accumulated_text

            # e. 若有 tool_calls：执行并继续循环
            if call_result.tool_calls:
                exec_result = await self._execute_tools(
                    call_result.tool_calls, tool_call_count
                )
                if exec_result.early_return is not None:
                    return final_text + exec_result.early_return
                tool_call_count = exec_result.tool_call_count
                # continue（继续循环让模型处理工具结果）
                continue

            # f. 若无 tool_calls：break，返回最终文本
            break

        logger.info("Agent 循环完成", tool_calls=tool_call_count)
        return final_text

    # ========================================================================
    # _run_loop 子方法
    # ========================================================================

    async def _prepare_context(self) -> list[dict[str, Any]] | str:
        """准备当前上下文，含速率限制检查。

        Returns:
            正常时返回上下文消息列表；速率限制触发时返回错误消息字符串。
        """
        # 速率限制检查（防止高额 API 费用）
        provider_name = type(self.provider).__name__
        if not llm_rate_limiter.check(f"llm:{provider_name}"):
            error_msg = "Rate limit exceeded for LLM calls, please wait"
            logger.warning("LLM 速率限制触发", provider=provider_name)
            await self._emit_error(error_msg)
            return error_msg

        # 获取当前上下文（内部触发 maybe_compress，实现每次工具调用后检查压缩）
        return await self.context_manager.get_context()

    async def _call_provider(
        self, context: list[dict[str, Any]], tools: list[dict[str, Any]]
    ) -> _ProviderCallResult:
        """调用 provider.chat 并流式处理 AgentEvent。

        Args:
            context: 当前上下文消息列表。
            tools: 工具定义列表。

        Returns:
            _ProviderCallResult 包含累积的文本、思考、工具调用、stop_reason
            及可能的错误消息。
        """
        accumulated_text = ""
        accumulated_thinking = ""
        tool_calls: list[ToolCall] = []
        stop_reason = ""
        provider_name = type(self.provider).__name__
        model_name = getattr(self.provider, "model", "unknown")

        llm_start = time.monotonic()
        try:
            async for event in self.provider.chat(
                cast(list[Message], context),
                tools=tools,
                system_prompt=self._effective_system_prompt,
                stream=True,
            ):
                if self._cancelled:
                    # 中断：返回已累积的文本
                    # （error_msg 为 None，由调用方检查 _cancelled）
                    return _ProviderCallResult(
                        accumulated_text=accumulated_text,
                        accumulated_thinking=accumulated_thinking,
                        tool_calls=tool_calls,
                        stop_reason=stop_reason,
                        error_msg=None,
                    )

                if isinstance(event, TextDelta):
                    accumulated_text += event.text
                    await self._emit_text_delta(event.text)
                elif isinstance(event, ThinkingDelta):
                    accumulated_thinking += event.text
                    await self._emit_thinking_delta(event.text)
                elif isinstance(event, ToolCall):
                    tool_calls.append(event)
                elif isinstance(event, Usage):
                    await self.context_manager.update_usage(
                        event.input_tokens, event.output_tokens
                    )
                    await self._emit_usage(event.input_tokens, event.output_tokens)
                    LLM_TOKENS_TOTAL.labels(
                        provider=provider_name, model=model_name, type="input"
                    ).inc(event.input_tokens)
                    LLM_TOKENS_TOTAL.labels(
                        provider=provider_name, model=model_name, type="output"
                    ).inc(event.output_tokens)
                    # 估算成本（美元）：input $3/M, output $15/M（GPT-4 级别参考价）
                    cost = event.input_tokens * 3e-6 + event.output_tokens * 15e-6
                    COST_TOTAL.labels(provider=provider_name, model=model_name).inc(
                        cost
                    )
                elif isinstance(event, Done):
                    stop_reason = event.stop_reason
                    # 结束本次 provider 调用
                    break
        except ProviderError as e:
            # Provider 调用失败：通知 UI，返回错误信息
            error_msg = f"[LLM 调用失败: {e}]"
            logger.exception("Provider 调用失败")
            LLM_ERRORS_TOTAL.labels(provider=provider_name, model=model_name).inc()
            await self._emit_error(error_msg)
            return _ProviderCallResult(
                accumulated_text=accumulated_text,
                accumulated_thinking=accumulated_thinking,
                tool_calls=tool_calls,
                stop_reason=stop_reason,
                error_msg=error_msg,
            )

        # 记录 LLM 请求延迟
        llm_duration = time.monotonic() - llm_start
        LLM_REQUEST_DURATION.labels(provider=provider_name, model=model_name).observe(
            llm_duration
        )

        return _ProviderCallResult(
            accumulated_text=accumulated_text,
            accumulated_thinking=accumulated_thinking,
            tool_calls=tool_calls,
            stop_reason=stop_reason,
            error_msg=None,
        )

    async def _process_response(
        self,
        accumulated_text: str,
        accumulated_thinking: str,
        tool_calls: list[ToolCall],
    ) -> None:
        """将 assistant 消息加入 context_manager，记录 session。

        Args:
            accumulated_text: LLM 累积的文本回复。
            accumulated_thinking: LLM 累积的思考过程。
            tool_calls: LLM 请求的工具调用列表。
        """
        # 使用 provider.format_assistant_message 构造 provider 原生格式 dict，
        # 将完整 dict 作为 content 存入 Message，provider 的 _convert_messages
        # 会检测并提取内部 dict（见 _convert_messages 中的嵌套 dict 处理）
        assistant_msg = self.provider.format_assistant_message(
            accumulated_text, tool_calls
        )
        await self.context_manager.add_message("assistant", assistant_msg)
        if accumulated_text:
            self._record_session_message("assistant", accumulated_text)
        elif tool_calls:
            # LLM 只返回了工具调用没有文本，记录工具调用摘要
            tool_summary = ", ".join(
                f"{tc.name}({', '.join(f'{k}={str(v)[:30]}' for k, v in tc.arguments.items())})"  # noqa: E501
                for tc in tool_calls
            )
            self._record_session_message("assistant", f"[调用工具: {tool_summary}]")

        # 记录 thinking 内容到 session
        if accumulated_thinking and self.session_manager is not None:
            try:
                self.session_manager.add_thinking(accumulated_thinking)
            except Exception as e:
                logger.warning("session 记录 thinking 失败", error=str(e))

    async def _execute_tools(
        self, tool_calls: list[ToolCall], tool_call_count: int
    ) -> _ToolExecResult:
        """执行工具调用列表，含循环检测、速率限制、lint 重试。

        只读工具（read_file/search_code 等）使用 asyncio.gather 并发执行，
        非幂等工具（file_write/file_edit/shell_exec）保持串行执行。
        执行结果的顺序与原始 tool_calls 顺序一致。

        Args:
            tool_calls: LLM 请求的工具调用列表。
            tool_call_count: 当前已累计的工具调用次数。

        Returns:
            _ToolExecResult 包含更新后的 tool_call_count 及可能的提前返回消息。
        """
        # ---- 阶段 1：前置检查（计数上限、中断、速率限制）----
        # 先做计数检查，确保不超过上限
        for _ in tool_calls:
            tool_call_count += 1
            if tool_call_count > self.max_tool_calls_per_turn:
                limit_msg = (
                    f"\n[已达到单轮工具调用上限 "
                    f"({self.max_tool_calls_per_turn})，停止执行]"
                )
                logger.warning(
                    "达到工具调用上限",
                    limit=self.max_tool_calls_per_turn,
                )
                await self._emit_error(limit_msg.strip())
                return _ToolExecResult(
                    tool_call_count=tool_call_count,
                    early_return=limit_msg,
                )

        if self._cancelled:
            return _ToolExecResult(
                tool_call_count=tool_call_count,
                early_return="",
            )

        # 速率限制检查（逐个检查，任一触发则提前返回）
        for tc in tool_calls:
            if not tool_rate_limiter.check(f"tool:{tc.name}"):
                error_msg = f"Rate limit exceeded for tool '{tc.name}', please wait"
                logger.warning("工具速率限制触发", tool=tc.name)
                await self._emit_error(error_msg)
                return _ToolExecResult(
                    tool_call_count=tool_call_count,
                    early_return=error_msg,
                )

        # ---- 阶段 2：分组执行 ----
        # 将 tool_calls 分为只读组和非幂等组，记录原始索引以保持顺序
        readonly_indices: list[int] = []
        non_readonly_indices: list[int] = []
        for i, tc in enumerate(tool_calls):
            if tc.name in READONLY_TOOL_NAMES:
                readonly_indices.append(i)
            else:
                non_readonly_indices.append(i)

        # 存储每个工具调用的结果，按原始索引位置
        indexed_results: dict[int, tuple[ToolCall, str, bool, int]] = {}

        # 2a. 并发执行只读工具
        if readonly_indices:
            readonly_tasks = []
            for i in readonly_indices:
                tc = tool_calls[i]
                readonly_tasks.append(self._execute_single_tool(tc))
            readonly_outcomes = await asyncio.gather(*readonly_tasks)

            for _idx, (i, outcome) in enumerate(
                zip(readonly_indices, readonly_outcomes, strict=False)
            ):
                tc = tool_calls[i]
                result_obj, duration_ms = outcome
                success = result_obj.success
                result_str = str(result_obj)
                # 发射 UI 回调
                await self._emit_tool_call(tc.name, tc.arguments)
                await self._emit_tool_result(tc.name, result_str, success)
                # 记录 session
                self._record_tool_call(tc.name, tc.arguments, result_str, duration_ms)
                tool_msg = (
                    f"[{tc.name}]"
                    f" {json.dumps(tc.arguments, ensure_ascii=False)[:100]}"
                    f"\n→ {result_str[:200]}"
                )
                self._record_session_message("tool", tool_msg)
                # 循环检测
                if self._loop_detector.record_call(tc.name, tc.arguments):
                    self._loop_detected = True
                    loop_msg = (
                        f"\n\n⚠️ 检测到重复调用模式："
                        f"连续 3 次调用 {tc.name} 且参数相似。"
                        f"请尝试不同的方法或策略。"
                        f"如果当前方法不奏效，考虑：\n"
                        f"1. 换一种实现方式\n"
                        f"2. 先检查当前状态再决定下一步\n"
                        f"3. 将问题分解为更小的步骤"
                    )
                    result_str += loop_msg
                indexed_results[i] = (tc, result_str, success, duration_ms)

        # 2b. 串行执行非幂等工具
        for i in non_readonly_indices:
            if self._cancelled:
                # 已收集的结果仍需写入 context_manager
                break

            tc = tool_calls[i]
            result_obj, duration_ms = await self._execute_single_tool(tc)
            success = result_obj.success
            result_str = str(result_obj)
            # 发射 UI 回调
            await self._emit_tool_call(tc.name, tc.arguments)
            await self._emit_tool_result(tc.name, result_str, success)
            # 记录 session
            self._record_tool_call(tc.name, tc.arguments, result_str, duration_ms)
            tool_msg = (
                f"[{tc.name}]"
                f" {json.dumps(tc.arguments, ensure_ascii=False)[:100]}"
                f"\n→ {result_str[:200]}"
            )
            self._record_session_message("tool", tool_msg)
            # 循环检测
            if self._loop_detector.record_call(tc.name, tc.arguments):
                self._loop_detected = True
                loop_msg = (
                    f"\n\n⚠️ 检测到重复调用模式："
                    f"连续 3 次调用 {tc.name} 且参数相似。"
                    f"请尝试不同的方法或策略。"
                    f"如果当前方法不奏效，考虑：\n"
                    f"1. 换一种实现方式\n"
                    f"2. 先检查当前状态再决定下一步\n"
                    f"3. 将问题分解为更小的步骤"
                )
                result_str += loop_msg
            # Lint 重试逻辑（仅非幂等工具需要）
            result_str = await self._handle_lint_retry(tc, result_str)
            indexed_results[i] = (tc, result_str, success, duration_ms)

        # ---- 阶段 3：按原始顺序写入 context_manager ----
        tool_result_role = self._get_tool_result_role()
        for i in range(len(tool_calls)):
            if i not in indexed_results:
                # 被中断跳过的非幂等工具，跳过
                continue
            tc, result_str, _success, _duration_ms = indexed_results[i]
            tool_result_msg = self.provider.format_tool_result(
                tool_result_role, tc.id, result_str
            )
            await self.context_manager.add_message(tool_result_role, tool_result_msg)

        return _ToolExecResult(
            tool_call_count=tool_call_count,
            early_return=None,
        )

    async def _execute_single_tool(self, tool_call: ToolCall) -> tuple[ToolResult, int]:
        """执行单个工具调用并计时，返回 (ToolResult, duration_ms)。

        每个工具调用的错误独立处理，一个失败不影响其他。

        Args:
            tool_call: 工具调用请求。

        Returns:
            元组 (ToolResult, 耗时毫秒数)。
        """
        start_time = time.monotonic()
        result = await self._execute_tool(tool_call)
        duration_ms = int((time.monotonic() - start_time) * 1000)
        return result, duration_ms

    async def _handle_lint_retry(self, tc: ToolCall, result: str) -> str:
        """处理 Lint 重试逻辑。

        若 hook_registry 可用且触发 should_retry，将 retry_message 作为
        tool_result 追加到消息历史，触发新一轮 LLM 调用（最多重试
        max_lint_retries 次，避免无限循环）。

        Args:
            tc: 当前工具调用。
            result: 当前工具执行结果字符串。

        Returns:
            可能经过 lint 重试修正后的结果字符串。
        """
        path = tc.arguments.get("path")
        lint_retry_count = 0
        if self.hook_registry is None:
            return result

        hook_result = await self.hook_registry.trigger_tool_after(tc.name, path, result)
        while (
            hook_result is not None
            and hook_result["should_retry"]
            and lint_retry_count < self.max_lint_retries
        ):
            lint_retry_count += 1
            retry_msg = hook_result.get("retry_message") or ""
            logger.info(
                "Lint 错误触发重试",
                tool_name=tc.name,
                path=path,
                retry_count=lint_retry_count,
                max_retries=self.max_lint_retries,
            )
            # 构造带 lint 重试计数的提示消息
            lint_retry_text = (
                f"[Lint 修复尝试 {lint_retry_count}/"
                f"{self.max_lint_retries}] {retry_msg}"
            )
            # 通知 UI 显示 lint 重试提示
            await self._emit_tool_result(tc.name, lint_retry_text, success=False)
            # 将 retry_message 作为 tool_result 追加到消息历史
            tool_result_role = self._get_tool_result_role()
            retry_tool_result = self.provider.format_tool_result(
                tool_result_role,
                tc.id,
                lint_retry_text,
            )
            await self.context_manager.add_message(tool_result_role, retry_tool_result)

            # 触发新一轮 LLM 调用，期望模型修复 lint 错误
            new_result = await self._call_llm_for_retry(tc)
            if new_result is None:
                # LLM 未返回工具调用或被中断：跳出重试循环
                break
            # 显示重试后的工具结果
            success = new_result.success
            result = str(new_result)
            await self._emit_tool_result(tc.name, result, success)
            # 再次触发 Hook 检查修复后的文件
            hook_result = await self.hook_registry.trigger_tool_after(
                tc.name, path, result
            )

        return result

    def _build_effective_system_prompt(self, user_input: str) -> str:
        """构造当前轮生效的系统提示。

        若 repo_mapper 可用，调用 build_for_query 生成仓库结构摘要并
        追加到系统提示末尾；否则返回原始系统提示。

        Args:
            user_input: 当前用户输入，用于驱动相关性排序。

        Returns:
            可能含 RepoMap 摘要的系统提示字符串。
        """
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
        """中断当前 LLM 调用。

        设置 _cancelled 标志，run 方法会在下次检查时退出并返回已累积的文本。
        """
        self._cancelled = True
        logger.info("收到中断请求")

    # ========================================================================
    # 内部辅助方法
    # ========================================================================

    async def _execute_tool(self, tool_call: ToolCall) -> ToolResult:
        """执行单个工具调用，返回结构化结果。

        内置工具和 MCP 工具均返回 ToolResult。
        工具不存在或执行异常时返回 ToolResult.fail。

        Args:
            tool_call: 工具调用请求。

        Returns:
            ToolResult 结构化结果。出错时 success 为 False。
        """
        tool_name = tool_call.name
        tracer = get_tracer("agent")
        with tracer.start_as_current_span(
            f"tool.{tool_name}", attributes={"tool": tool_name}
        ) as span:
            _inject_trace_id(span)
            tool = self.tool_registry.get(tool_name)
            if tool is None:
                logger.warning("未知工具", name=tool_name)
                return ToolResult.fail(f"unknown tool '{tool_name}'")

            try:
                start_time = time.monotonic()
                result = await tool.execute(
                    tool_call.arguments, self.sandbox, self.approval
                )
                duration = time.monotonic() - start_time
                TOOL_DURATION.labels(tool=tool_name).observe(duration)
                TOOL_CALLS_TOTAL.labels(
                    tool=tool_name, status="success" if result.success else "error"
                ).inc()
                return result
            except TimeoutError:
                # 幂等工具超时自动重试一次，非幂等工具返回错误
                if tool.idempotent:
                    logger.warning("幂等工具超时，自动重试", name=tool_name)
                    try:
                        result = await tool.execute(
                            tool_call.arguments, self.sandbox, self.approval
                        )
                        TOOL_CALLS_TOTAL.labels(
                            tool=tool_name,
                            status="success" if result.success else "error",
                        ).inc()
                        return result
                    except Exception as retry_e:
                        logger.exception("幂等工具重试失败", name=tool_name)
                        TOOL_CALLS_TOTAL.labels(tool=tool_name, status="error").inc()
                        return ToolResult.fail(
                            f"tool {tool_name} timeout (retry failed): {retry_e}"
                        )
                else:
                    logger.warning("非幂等工具超时，需手动重试", name=tool_name)
                    TOOL_CALLS_TOTAL.labels(tool=tool_name, status="error").inc()
                    return ToolResult.fail(
                        f"tool {tool_name} timed out "
                        "(non-idempotent, manual retry required)"
                    )
            except Exception as e:
                # 捕获 ToolError/SecurityError 及其他异常，优雅处理
                logger.exception("工具执行异常", name=tool_name)
                TOOL_CALLS_TOTAL.labels(tool=tool_name, status="error").inc()
                return ToolResult.fail(f"executing tool {tool_name}: {e}")

    async def _call_llm_for_retry(
        self, original_tool_call: ToolCall
    ) -> ToolResult | None:
        """在 lint 重试循环中调用 LLM 获取修复后的工具调用并执行。

        获取当前上下文，调用 provider.chat，期望模型返回修复后的工具调用。
        若模型返回工具调用，则执行并返回 ToolResult；若返回纯文本或被中断，返回 None。

        Args:
            original_tool_call: 原始触发 lint 错误的工具调用（用于日志）。

        Returns:
            修复后的工具执行 ToolResult；LLM 未返回工具调用或被中断时返回 None。
        """
        if self._cancelled:
            return None

        context = await self.context_manager.get_context()
        tools = self._get_tools_format()
        retry_tool_calls: list[ToolCall] = []
        retry_text = ""

        try:
            async for event in self.provider.chat(
                cast(list[Message], context),
                tools=tools,
                system_prompt=self._effective_system_prompt,
                stream=True,
            ):
                if self._cancelled:
                    return None
                if isinstance(event, TextDelta):
                    retry_text += event.text
                    await self._emit_text_delta(event.text)
                elif isinstance(event, ThinkingDelta):
                    await self._emit_thinking_delta(event.text)
                elif isinstance(event, ToolCall):
                    retry_tool_calls.append(event)
                elif isinstance(event, Usage):
                    await self.context_manager.update_usage(
                        event.input_tokens, event.output_tokens
                    )
                    await self._emit_usage(event.input_tokens, event.output_tokens)
                elif isinstance(event, Done):
                    break
        except ProviderError as e:
            provider_name = type(self.provider).__name__
            model_name = getattr(self.provider, "model", "unknown")
            LLM_ERRORS_TOTAL.labels(provider=provider_name, model=model_name).inc()
            logger.warning(
                "Lint 重试时 LLM 调用失败",
                error=str(e),
                original_tool=original_tool_call.name,
            )
            await self._emit_error(f"[LLM 调用失败: {e}]")
            return None

        # 将 assistant 消息加入 context_manager
        assistant_msg = self.provider.format_assistant_message(
            retry_text, retry_tool_calls
        )
        await self.context_manager.add_message("assistant", assistant_msg)
        self._record_session_message("assistant", retry_text)

        if not retry_tool_calls:
            # LLM 未返回工具调用：返回 None，由调用方跳出重试循环
            return None

        # 执行所有工具调用（修复后的 write_file/edit_file 等）
        last_result: ToolResult | None = None
        tool_result_role = self._get_tool_result_role()
        for retry_tc in retry_tool_calls:
            await self._emit_tool_call(retry_tc.name, retry_tc.arguments)
            start_time = time.monotonic()
            retry_result = await self._execute_tool(retry_tc)
            duration_ms = int((time.monotonic() - start_time) * 1000)
            # 转为字符串以兼容记录和格式化
            retry_result_str = str(retry_result)
            self._record_tool_call(
                retry_tc.name, retry_tc.arguments, retry_result_str, duration_ms
            )

            # 将每个 tool_result 加入 context_manager
            retry_tool_result_msg = self.provider.format_tool_result(
                tool_result_role, retry_tc.id, retry_result_str
            )
            await self.context_manager.add_message(
                tool_result_role, retry_tool_result_msg
            )
            last_result = retry_result

        return last_result

    def _get_tools_format(self) -> list[dict[str, Any]]:
        """根据 provider 类型返回对应格式的工具定义。

        - AnthropicProvider → to_anthropic_format()
        - 其他（OpenAICompatProvider 等 OpenAI 兼容）→ to_openai_format()

        Returns:
            工具定义列表（provider 原生格式）。
        """
        if isinstance(self.provider, AnthropicProvider):
            return cast(
                list[dict[str, Any]],
                self.tool_registry.to_anthropic_format(),
            )
        # 默认使用 OpenAI 格式（OpenAICompatProvider 及其他兼容 provider）
        return cast(
            list[dict[str, Any]],
            self.tool_registry.to_openai_format(),
        )

    def _get_tool_result_role(self) -> str:
        """根据 provider 类型返回工具结果消息的角色。

        - AnthropicProvider → "user"（tool_result 作为 user 消息的 content block）
        - 其他（OpenAICompatProvider 等 OpenAI 兼容）→ "tool"

        Returns:
            工具结果消息角色字符串。
        """
        if isinstance(self.provider, AnthropicProvider):
            return _TOOL_RESULT_ROLE_ANTHROPIC
        return _TOOL_RESULT_ROLE_OPENAI

    # ========================================================================
    # UI 回调辅助方法
    # ========================================================================
    # ui_callback 是可选对象，若有则调用其方法；为 None 时静默跳过。
    # 所有回调调用都包裹在 try/except 中，避免 UI 错误影响 Agent 循环。

    async def _emit_event(self, emit_fn: Any, *args: Any, **kwargs: Any) -> None:
        """安全调用 UI 回调，异常不中断主流程。

        Args:
            emit_fn: ui_callback 上的异步方法（如 on_text_delta）。
            *args, **kwargs: 传递给 emit_fn 的参数。
        """
        if self.ui_callback is None:
            return
        try:
            await emit_fn(*args, **kwargs)
        except Exception:
            logger.debug("UI 回调异常", exc_info=True)

    async def _emit_text_delta(self, text: str) -> None:
        """通知流式文本片段。"""
        await self._emit_event(self.ui_callback.on_text_delta, text)  # type: ignore[union-attr]

    async def _emit_thinking_delta(self, text: str) -> None:
        """通知思考过程片段。"""
        await self._emit_event(self.ui_callback.on_thinking_delta, text)  # type: ignore[union-attr]

    async def _emit_tool_call(self, name: str, arguments: dict[str, Any]) -> None:
        """通知工具调用开始。"""
        await self._emit_event(self.ui_callback.on_tool_call, name, arguments)  # type: ignore[union-attr]

    async def _emit_tool_result(self, name: str, result: str, success: bool) -> None:
        """通知工具执行结果。"""
        await self._emit_event(self.ui_callback.on_tool_result, name, result, success)  # type: ignore[union-attr]

    async def _emit_usage(self, input_tokens: int, output_tokens: int) -> None:
        """通知用量信息。"""
        await self._emit_event(self.ui_callback.on_usage, input_tokens, output_tokens)  # type: ignore[union-attr]

    async def _emit_error(self, error: str) -> None:
        """通知错误。"""
        await self._emit_event(self.ui_callback.on_error, error)  # type: ignore[union-attr]

    async def _emit_turn_end(self) -> None:
        """通知单次 run 调用结束。"""
        await self._emit_event(self.ui_callback.on_turn_end)  # type: ignore[union-attr]


__all__ = ["AgentLoop", "LoopDetector", "UICallback", "DEFAULT_SYSTEM_PROMPT"]
