"""单工具执行器。

封装"安全执行一个工具调用"的原语：注册表查找、沙箱/审批透传、超时与
幂等重试。不涉及会话记录、UI 发射、上下文写入或 lint 重试，
这些编排职责由 AgentLoop 负责。
"""

from __future__ import annotations

import time

import structlog

from codepilot.providers.base import ToolCall
from codepilot.security.output_filter import sanitize_tool_result
from codepilot.telemetry.spans import record_exception, trace
from codepilot.tools.registry import (
    ApprovalProtocol,
    SandboxProtocol,
    ToolRegistry,
    ToolResult,
)

logger = structlog.get_logger(__name__)


class ToolExecutor:
    """单工具执行器。

    依赖工具注册表与可选的沙箱/审批校验器，提供执行单个工具调用的方法。
    """

    def __init__(
        self,
        tool_registry: ToolRegistry,
        sandbox: SandboxProtocol | None = None,
        approval: ApprovalProtocol | None = None,
    ) -> None:
        self.tool_registry = tool_registry
        self.sandbox = sandbox
        self.approval = approval

    async def execute(self, tool_call: ToolCall) -> ToolResult:
        """执行单个工具调用，返回结构化结果。

        内置工具和 MCP 工具均返回 ToolResult。
        工具不存在或执行异常时返回 ToolResult.fail。

        Args:
            tool_call: 工具调用请求。

        Returns:
            ToolResult 结构化结果。出错时 success 为 False。
        """
        tool_name = tool_call.name
        tool = self.tool_registry.get(tool_name)
        if tool is None:
            logger.warning("未知工具", name=tool_name)
            return ToolResult.fail(f"unknown tool '{tool_name}'")

        try:
            span_name = f"tool.{tool_name}"
            args_str = str(tool_call.arguments)[:500]
            with trace(span_name, tool_name=tool_name, arguments=args_str):
                result = await tool.execute(
                    tool_call.arguments, self.sandbox, self.approval
                )
            # 接入 output_filter：对工具结果做敏感信息脱敏
            if result.success and result.data:
                result.data = sanitize_tool_result(result.data)
            elif result.error:
                result.error = sanitize_tool_result(result.error)
            return result
        except TimeoutError:
            # 幂等工具超时自动重试一次，非幂等工具返回错误
            if tool.idempotent:
                logger.warning("幂等工具超时，自动重试", name=tool_name)
                try:
                    with trace(span_name, tool_name=tool_name, arguments=args_str):
                        return await tool.execute(
                            tool_call.arguments, self.sandbox, self.approval
                        )
                except Exception as retry_e:
                    logger.exception("幂等工具重试失败", name=tool_name)
                    return ToolResult.fail(
                        f"tool {tool_name} timeout (retry failed): {retry_e}"
                    )
            else:
                logger.warning("非幂等工具超时，需手动重试", name=tool_name)
                return ToolResult.fail(
                    f"tool {tool_name} timed out "
                    "(non-idempotent, manual retry required)"
                )
        except Exception as e:
            # 捕获 ToolError/SecurityError 及其他异常，优雅处理
            logger.exception("工具执行异常", name=tool_name)
            return ToolResult.fail(f"executing tool {tool_name}: {e}")

    async def execute_with_timing(self, tool_call: ToolCall) -> tuple[ToolResult, int]:
        """执行单个工具调用并计时，返回 (ToolResult, duration_ms)。

        每个工具调用的错误独立处理，一个失败不影响其他。
        """
        start_time = time.monotonic()
        result = await self.execute(tool_call)
        duration_ms = int((time.monotonic() - start_time) * 1000)
        return result, duration_ms


__all__ = ["ToolExecutor"]
