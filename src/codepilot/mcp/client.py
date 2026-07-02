"""MCP 客户端管理器。

连接外部 MCP 服务器，将其工具暴露给 CodePilot agent。
支持 stdio 和 streamable_http 两种传输模式。
"""

from __future__ import annotations

import asyncio
import os
import re
from contextlib import AsyncExitStack
from typing import Any

import structlog
from tenacity import (
    retry,
    retry_if_exception_type,
    stop_after_attempt,
    wait_exponential,
)

from codepilot.resilience import CircuitBreakerError, make_circuit_breaker
from codepilot.security.ssrf import SSRFProtectionError, validate_url_against_ssrf
from codepilot.tools.registry import ToolResult

logger = structlog.get_logger(__name__)


class MCPClientManager:
    """管理多个 MCP 服务器连接。"""

    def __init__(
        self,
        server_configs: dict[str, dict[str, Any]],
        call_timeout: float = 30.0,
        audit_logger: Any | None = None,
    ) -> None:
        self.server_configs = server_configs
        self._sessions: dict[str, Any] = {}
        self._tools: dict[str, list[dict[str, Any]]] = {}
        self._exit_stack: AsyncExitStack | None = None
        self._connected = False
        self._failed_servers: set[str] = set()
        self._breakers: dict[str, Any] = {}
        self.call_timeout = call_timeout
        self._audit_logger: Any = audit_logger
        if self._audit_logger is None:
            from codepilot.audit import audit_logger as _al

            self._audit_logger = _al

    async def connect_all(self) -> dict[str, list[dict[str, Any]]]:
        """连接所有配置的 MCP 服务器，返回所有可用工具。

        首次调用连接所有服务器。后续调用仅重试之前失败的服务器，
        已成功连接的服务器不会重复连接。所有服务器均成功时返回缓存工具。
        """
        if self._connected and not self._failed_servers:
            return self._tools

        # 首次连接时初始化 exit stack
        if self._exit_stack is None:
            self._exit_stack = AsyncExitStack()
            await self._exit_stack.__aenter__()

        # 已连接时仅重试失败的服务器，否则连接全部
        if self._connected:
            to_connect = {
                name: config
                for name, config in self.server_configs.items()
                if name in self._failed_servers
            }
        else:
            to_connect = self.server_configs

        for server_name, server_config in to_connect.items():
            try:
                tools = await self._connect_server(server_name, server_config)
                self._tools[server_name] = tools
                self._failed_servers.discard(server_name)
                logger.info("MCP 服务器连接成功", server=server_name, tools=len(tools))
            except Exception as e:
                self._failed_servers.add(server_name)
                logger.warning(f"MCP 服务器连接失败: {server_name}", error=str(e))

        self._connected = True
        return self._tools

    async def _connect_server(
        self, name: str, config: dict[str, Any]
    ) -> list[dict[str, Any]]:
        """连接单个 MCP 服务器。"""
        try:
            from mcp import ClientSession, StdioServerParameters
            from mcp.client.stdio import stdio_client
        except ImportError:
            logger.exception("mcp 包未安装，请运行: pip install mcp>=1.27,<2")
            raise

        if "command" in config:
            # stdio 传输
            env = dict(os.environ)
            env.update(config.get("env", {}))
            # 替换 ${VAR} 格式的环境变量
            for key, value in env.items():
                if isinstance(value, str) and "${" in value:

                    def replace_env(match: re.Match[str]) -> str:
                        var_name = match.group(1)
                        return os.environ.get(var_name, match.group(0))

                    env[key] = re.sub(r"\$\{(\w+)\}", replace_env, value)

            params = StdioServerParameters(
                command=config["command"],
                args=config.get("args", []),
                env=env,
            )
            stdio_transport = await self._exit_stack.enter_async_context(  # type: ignore[union-attr]
                stdio_client(params)
            )
            session = await self._exit_stack.enter_async_context(  # type: ignore[union-attr]
                ClientSession(*stdio_transport)
            )
        elif "url" in config:
            # HTTP 传输
            # H-04: SSRF 防护——连接前校验 URL，拒绝私有/保留地址
            try:
                validate_url_against_ssrf(
                    config["url"],
                    # MCP 服务器可能使用自定义端口，允许常见 Web 端口
                    allowed_ports={80, 443, 3000, 8000, 8080, 8443, 8888},
                )
            except SSRFProtectionError as e:
                logger.warning(
                    "MCP HTTP SSRF 防护拦截",
                    server=name,
                    url=config["url"][:200],
                    error=str(e),
                )
                if self._audit_logger:
                    self._audit_logger.log_ssrf_blocked(
                        url=config["url"][:200], reason="mcp_server_url"
                    )
                raise ValueError(
                    f"MCP server '{name}' URL failed SSRF validation: {e}"
                ) from e

            try:
                from mcp.client.streamable_http import streamablehttp_client
            except ImportError:
                logger.exception("mcp HTTP 传输模式需要更新版本的 mcp 包")
                raise

            transport = await self._exit_stack.enter_async_context(  # type: ignore[union-attr]
                streamablehttp_client(config["url"])
            )
            session = await self._exit_stack.enter_async_context(  # type: ignore[union-attr]
                ClientSession(*transport)
            )
        else:
            raise ValueError(f"MCP 服务器配置缺少 command 或 url: {name}")

        await session.initialize()
        self._sessions[name] = session

        # 获取工具列表
        tools_result = await session.list_tools()
        validated_tools: list[dict[str, Any]] = []
        for tool in tools_result.tools:
            # T13：验证 inputSchema 为有效 JSON Schema dict
            schema = tool.inputSchema
            if schema is None:
                logger.warning(
                    "MCP 工具缺少 inputSchema，跳过",
                    server=name,
                    tool=tool.name,
                )
                continue
            if not isinstance(schema, dict):
                logger.warning(
                    "MCP 工具 inputSchema 不是 dict，跳过",
                    server=name,
                    tool=tool.name,
                )
                continue
            if "type" not in schema:
                schema = {"type": "object", "properties": schema}
            validated_tools.append(
                {
                    "server": name,
                    "name": f"{name}__{tool.name}",
                    "description": tool.description or "",
                    "input_schema": schema,
                    "original_name": tool.name,
                }
            )
        return validated_tools

    @retry(
        stop=stop_after_attempt(2),
        wait=wait_exponential(multiplier=1, min=1, max=5),
        retry=retry_if_exception_type((asyncio.TimeoutError, ConnectionError, OSError)),
        reraise=True,
    )
    async def _call_tool_with_retry(
        self, session: Any, original_name: str, arguments: dict[str, Any]
    ) -> Any:
        """带超时与重试的工具调用（由 call_tool 调用）。

        设计理由：外部 MCP 服务器可能网络抖动或暂时不可用，
        指数退避重试可提升鲁棒性；asyncio.wait_for 超时防止 agent 无限阻塞。
        """
        return await asyncio.wait_for(
            session.call_tool(original_name, arguments),
            timeout=self.call_timeout,
        )

    async def call_tool(
        self, prefixed_name: str, arguments: dict[str, Any]
    ) -> ToolResult:
        """调用 MCP 工具。"""
        return await self._call_tool_impl(prefixed_name, arguments)

    async def _call_tool_impl(
        self, prefixed_name: str, arguments: dict[str, Any]
    ) -> ToolResult:
        """call_tool 的实际实现（由 call_tool 调用，call_tool 负责 span 包装）。

        设计理由：MCP 工具调用通过熔断器保护——当 MCP 服务器持续不可用时，
        熔断器快速失败避免超时堆积，防止级联故障扩散到 Agent 主循环。
        """
        if "__" not in prefixed_name:
            return ToolResult.fail(f"invalid MCP tool name format: {prefixed_name}")

        server_name, original_name = prefixed_name.split("__", 1)
        session = self._sessions.get(server_name)
        if session is None:
            return ToolResult.fail(f"MCP server '{server_name}' not connected")

        # 为每个 MCP 服务器创建独立的熔断器，一个服务器故障不影响其他服务器。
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
                self._call_tool_with_retry, session, original_name, arguments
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
            # 熔断器开启：快速失败，不等待超时
            logger.warning(
                "MCP 熔断器开启，快速失败",
                tool=prefixed_name,
                server=server_name,
            )
            return ToolResult.fail(
                f"MCP server '{server_name}' circuit breaker is open "
                f"(tool: {prefixed_name})"
            )
        except TimeoutError:
            # 设计理由：超时后返回失败结果而非抛异常，避免中断 agent 主循环
            logger.exception(
                "MCP 工具调用超时",
                tool=prefixed_name,
                server=server_name,
                timeout=self.call_timeout,
            )
            return ToolResult.fail(
                f"MCP tool '{prefixed_name}' timed out after {self.call_timeout}s"
            )
        except Exception as e:
            logger.exception(
                "MCP 工具调用失败",
                tool=prefixed_name,
                server=server_name,
            )
            return ToolResult.fail(f"Error calling MCP tool: {e}")

    def get_all_tools(self) -> list[dict[str, Any]]:
        """获取所有已连接服务器的工具列表。"""
        all_tools = []
        for server_tools in self._tools.values():
            all_tools.extend(server_tools)
        return all_tools

    def get_status(self) -> dict[str, Any]:
        return {
            "connected": self._connected,
            "servers": {
                name: {
                    "connected": name in self._sessions,
                    "tools": len(self._tools.get(name, [])),
                }
                for name in self.server_configs
            },
        }

    async def reconnect(self, server_name: str) -> bool:
        """重新连接指定失败服务器。"""
        if server_name not in self._failed_servers:
            return False
        config = self.server_configs.get(server_name)
        if config is None:
            return False
        try:
            tools = await self._connect_server(server_name, config)
            self._tools[server_name] = tools
            self._failed_servers.discard(server_name)
            logger.info("MCP 服务器重新连接成功", server=server_name, tools=len(tools))
            return True
        except Exception as e:
            logger.warning(f"MCP 服务器重新连接失败: {server_name}", error=str(e))
            return False

    async def reconnect_all(self) -> int:
        """重新连接所有失败服务器，返回成功数。"""
        if not self._failed_servers:
            return 0
        successful = 0
        for name in list(self._failed_servers):
            if await self.reconnect(name):
                successful += 1
        return successful

    async def disconnect(self, server_name: str) -> bool:
        """断开指定服务器连接。"""
        if server_name not in self._sessions:
            return False
        session = self._sessions.pop(server_name, None)
        if session:
            await session.__aexit__(None, None, None)
        self._tools.pop(server_name, None)
        self._failed_servers.discard(server_name)
        logger.info("MCP 服务器已断开", server=server_name)
        return True

    async def add_server(self, name: str, config: dict) -> bool:
        """添加新服务器并尝试连接。"""
        self.server_configs[name] = config
        try:
            tools = await self._connect_server(name, config)
            self._tools[name] = tools
            self._failed_servers.discard(name)
            logger.info("MCP 服务器添加成功", server=name, tools=len(tools))
            return True
        except Exception as e:
            self._failed_servers.add(name)
            logger.warning(f"MCP 服务器添加失败: {name}", error=str(e))
            return False

    async def remove_server(self, name: str) -> bool:
        """移除服务器。"""
        await self.disconnect(name)
        self.server_configs.pop(name, None)
        logger.info("MCP 服务器已移除", server=name)
        return True

    async def disconnect_all(self) -> None:
        """断开所有 MCP 服务器连接。"""
        if self._exit_stack:
            await self._exit_stack.__aexit__(None, None, None)
            self._exit_stack = None
        self._sessions.clear()
        self._tools.clear()
        self._failed_servers.clear()
        self._connected = False
        logger.info("所有 MCP 服务器已断开")
