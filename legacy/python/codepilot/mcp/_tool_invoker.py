"""MCP 工具调用器 — 封装熔断器、重试、超时与结果解析。"""

from __future__ import annotations

import asyncio
from typing import Any

import structlog
from tenacity import (
    retry,
    retry_if_exception_type,
    stop_after_attempt,
    wait_exponential,
)

from codepilot.tools._resilience import CircuitBreakerError, make_circuit_breaker
from codepilot.tools.registry import ToolResult

logger = structlog.get_logger(__name__)


class MCPToolInvoker:
    """MCP 工具调用器，为每个 MCP 服务器维护独立熔断器。"""

    def __init__(self, call_timeout: float = 30.0) -> None:
        self.call_timeout = call_timeout
        self._breakers: dict[str, Any] = {}

    @retry(
        stop=stop_after_attempt(2),
        wait=wait_exponential(multiplier=1, min=1, max=5),
        retry=retry_if_exception_type((asyncio.TimeoutError, ConnectionError, OSError)),
        reraise=True,
    )
    async def _call_with_retry(
        self, session: Any, original_name: str, arguments: dict[str, Any]
    ) -> Any:
        return await asyncio.wait_for(
            session.call_tool(original_name, arguments),
            timeout=self.call_timeout,
        )

    async def invoke(
        self, session: Any, server_name: str, prefixed_name: str, original_name: str, arguments: dict[str, Any]
    ) -> ToolResult:
        breaker = self._breakers.get(server_name)
        if breaker is None:
            breaker = make_circuit_breaker(
                f"mcp-{server_name}",
                fail_max=3,
                reset_timeout=30.0,
            )
            self._breakers[server_name] = breaker

        try:
            result = await breaker.call_async(
                self._call_with_retry, session, original_name, arguments
            )
            if result.content:
                text = "\n".join(
                    item.text for item in result.content if hasattr(item, "text")
                )
                return ToolResult.ok(text, server=server_name, tool=original_name)
            return ToolResult.ok(
                "Tool executed successfully (no output)",
                server=server_name,
                tool=original_name,
            )
        except CircuitBreakerError:
            logger.warning("MCP 熔断器开启，快速失败", tool=prefixed_name, server=server_name)
            return ToolResult.fail(
                f"MCP server '{server_name}' circuit breaker is open (tool: {prefixed_name})"
            )
        except TimeoutError:
            logger.exception("MCP 工具调用超时", tool=prefixed_name, server=server_name, timeout=self.call_timeout)
            return ToolResult.fail(
                f"MCP tool '{prefixed_name}' timed out after {self.call_timeout}s"
            )
        except Exception as e:
            logger.exception("MCP 工具调用失败", tool=prefixed_name, server=server_name)
            return ToolResult.fail(f"Error calling MCP tool: {e}")
