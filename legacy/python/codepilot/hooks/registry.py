"""Hook 注册表与抽象基类。

定义 HookEvent 枚举（14 种事件）、HookResult TypedDict（含 cancel/contextModification/overrideInput）、
BaseHook 抽象基类、HookRegistry 注册表。

P1-10: 从 6 种事件扩展到 14 种，增强 HookResult 支持 cancel/contextModification/overrideInput/review。

Hook 系统用于在工具调用前后、会话开始/结束、错误、压缩、Agent 生命周期等事件点
插入自定义逻辑（如自动 lint、自动 git 提交）。所有 Hook 必须实现 on_event 方法，
禁止抛异常（异常由调用方包裹 try/except 保护）。

参考：cline 的 14 种 Hook 事件类型 + HookOutput。
"""

from __future__ import annotations

import abc
import enum
from typing import Any, TypedDict

import structlog

logger = structlog.get_logger(__name__)


# ============================================================================
# HookEvent 枚举（14 种事件）
# ============================================================================


class HookEvent(enum.Enum):
    """Hook 事件类型（14 种，参考 cline）。

    P1-10: 从 6 种扩展到 14 种。
    """

    # --- 已有事件（6 种）---
    TOOL_CALL_BEFORE = "tool_call_before"  # 工具调用前
    TOOL_CALL_AFTER = "tool_call_after"  # 工具调用后
    TURN_END = "turn_end"  # 单轮结束
    SESSION_START = "session_start"  # 会话开始
    SESSION_END = "session_end"  # 会话结束
    ERROR = "error"  # 错误发生

    # --- 新增事件（8 种）---
    PRE_COMPACT = "pre_compact"  # 压缩前
    POST_COMPACT = "post_compact"  # 压缩后
    USER_PROMPT_SUBMIT = "user_prompt_submit"  # 用户提交输入
    SESSION_SHUTDOWN = "session_shutdown"  # 会话关闭
    AGENT_START = "agent_start"  # Agent 开始执行
    AGENT_END = "agent_end"  # Agent 结束执行
    AGENT_ERROR = "agent_error"  # Agent 错误
    AGENT_ABORT = "agent_abort"  # Agent 中断


# ============================================================================
# HookResult TypedDict（增强版）
# ============================================================================


class HookResult(TypedDict, total=False):
    """Hook 执行结果（P1-10 增强）。

    向后兼容：原有字段（success/output/should_retry/retry_message）保持不变。
    新增字段（contextModification/overrideInput/review/cancel）为可选。

    Attributes:
        success: 是否成功执行（不抛异常）。
        output: 输出信息（用于日志/调试）。
        should_retry: 是否应触发重试（仅 TOOL_CALL_AFTER 有效）。
        retry_message: 重试提示消息（应触发重试时非空）。
        context_modification: 上下文修改（P1-10 新增，PreCompact/UserPromptSubmit 有效）。
        override_input: 覆盖工具输入（P1-10 新增，TOOL_CALL_BEFORE 有效）。
        review: 标记需审查（P1-10 新增，标记操作需要人工审查）。
        cancel: 取消当前操作（P1-10 新增，True 时取消正在执行的操作）。
    """

    success: bool
    output: str
    should_retry: bool
    retry_message: str | None
    context_modification: dict[str, Any] | None  # P1-10: 上下文修改
    override_input: dict[str, Any] | None  # P1-10: 覆盖工具输入
    review: bool  # P1-10: 标记需审查
    cancel: bool  # P1-10: 取消当前操作


# ============================================================================
# BaseHook 抽象基类
# ============================================================================


class BaseHook(abc.ABC):
    """Hook 抽象基类。

    所有 Hook 继承此类，实现 name 和 on_event 方法。
    on_event 禁止抛异常，异常情况应返回 success=False 的 HookResult。
    """

    @abc.abstractmethod
    def name(self) -> str:
        """返回 Hook 名称（用于日志与调试）。"""
        ...

    @abc.abstractmethod
    async def on_event(self, event: HookEvent, context: dict[str, Any]) -> HookResult:
        """处理事件，返回 HookResult。

        Args:
            event: 事件类型。
            context: 事件上下文（含 tool_name、path、result 等字段）。

        Returns:
            HookResult。禁止抛异常，异常情况返回 success=False。
        """
        ...


# ============================================================================
# HookRegistry 注册表
# ============================================================================


class HookRegistry:
    """Hook 注册表，管理所有已注册的 Hook。

    按注册顺序调用所有 Hook 的 on_event 方法。
    trigger_tool_after 返回第一个 should_retry=True 的结果（首个重试优先）。
    P1-10: 支持 cancel 短路语义（任何 Hook 返回 cancel=True 时停止执行后续 Hook）。
    """

    def __init__(self) -> None:
        self._hooks: list[BaseHook] = []

    def register(self, hook: BaseHook) -> None:
        """注册 Hook，追加到 _hooks 末尾。

        Args:
            hook: 待注册的 Hook 实例。
        """
        self._hooks.append(hook)
        logger.debug("Hook 已注册", name=hook.name())

    async def trigger(
        self,
        event: HookEvent,
        context: dict[str, Any],
    ) -> list[HookResult]:
        """按注册顺序触发所有 Hook 的 on_event。

        单个 Hook 抛异常时记录 warning 并跳过，不影响其他 Hook。
        P1-10: 支持取消短路——当某个 Hook 返回 cancel=True 时停止执行后续 Hook。

        Args:
            event: 事件类型。
            context: 事件上下文。

        Returns:
            所有已执行 Hook 的结果列表（按注册顺序）。
        """
        return await self._trigger_impl(event, context)

    async def _trigger_impl(
        self,
        event: HookEvent,
        context: dict[str, Any],
    ) -> list[HookResult]:
        """trigger 的实际实现（由 trigger 调用，trigger 负责 span 包装）。"""
        results: list[HookResult] = []
        for hook in self._hooks:
            try:
                result = await hook.on_event(event, context)
                # 确保必要字段存在
                if "success" not in result:
                    result["success"] = True
                if "output" not in result:
                    result["output"] = ""
                if "should_retry" not in result:
                    result["should_retry"] = False
                results.append(result)

                # P1-10: cancel 短路语义
                if result.get("cancel", False):
                    logger.info(
                        "Hook 触发取消，停止后续 Hook",
                        hook_name=hook.name(),
                        event=event.value,
                    )
                    break
            except Exception as e:
                logger.warning(
                    "Hook 执行异常",
                    hook_name=hook.name(),
                    error=str(e),
                )
                results.append(
                    HookResult(
                        success=False,
                        output="",
                        should_retry=False,
                        retry_message=None,
                    )
                )
        return results

    async def trigger_tool_after(
        self,
        tool_name: str,
        path: str | None,
        result: str,
    ) -> HookResult | None:
        """触发 TOOL_CALL_AFTER 事件，返回第一个 should_retry=True 的结果。

        短路语义：当某个 Hook 返回 should_retry=True 时，立即停止执行后续 Hook。
        这避免了不必要的计算（如第二个 lint hook 重复扫描同一文件）。

        Args:
            tool_name: 工具名称。
            path: 工具操作的文件路径（可为 None）。
            result: 工具执行结果文本。

        Returns:
            第一个 should_retry=True 的 HookResult，无则返回 None。
        """
        context: dict[str, Any] = {
            "tool_name": tool_name,
            "path": path,
            "result": result,
        }
        for hook in self._hooks:
            try:
                r = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)
                if r.get("should_retry"):
                    return r
                # P1-10: cancel 也短路
                if r.get("cancel", False):
                    return r
            except Exception as e:
                logger.warning(
                    "Hook 执行异常",
                    hook_name=hook.name(),
                    error=str(e),
                )
        return None

    async def trigger_tool_before(
        self,
        tool_name: str,
        arguments: dict[str, Any],
    ) -> HookResult | None:
        """触发 TOOL_CALL_BEFORE 事件，返回第一个 override_input 或 cancel 的结果。

        P1-10 新增：支持工具调用前的输入覆盖和取消。

        Args:
            tool_name: 工具名称。
            arguments: 工具参数。

        Returns:
            第一个含 override_input 或 cancel 的 HookResult，无则返回 None。
        """
        context: dict[str, Any] = {
            "tool_name": tool_name,
            "arguments": arguments,
        }
        for hook in self._hooks:
            try:
                r = await hook.on_event(HookEvent.TOOL_CALL_BEFORE, context)
                if r.get("override_input") or r.get("cancel", False):
                    return r
            except Exception as e:
                logger.warning(
                    "Hook 执行异常",
                    hook_name=hook.name(),
                    error=str(e),
                )
        return None


__all__ = ["HookEvent", "HookResult", "BaseHook", "HookRegistry"]
