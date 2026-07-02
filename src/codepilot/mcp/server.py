"""MCP Server 模式：将 CodePilot 内置工具暴露为 MCP 服务。

其他 MCP 客户端（如 Claude Desktop、VS Code 等）可以通过
stdio 或 SSE 连接到此服务器，使用 CodePilot 的文件读写、
代码搜索、shell 执行等工具。

用法:
    codepilot --serve-mcp  # stdio 模式（默认，适配 Claude Desktop）
    codepilot --serve-mcp --mcp-port 8080  # SSE 模式
"""

from __future__ import annotations

import json
from typing import Any

import structlog

logger = structlog.get_logger(__name__)


class CodePilotMCPServer:
    """MCP Server：将 ToolRegistry 中的工具暴露为 MCP 工具。

    支持两种传输模式：
    - stdio（默认）：通过 stdin/stdout 通信，适用于 Claude Desktop 等
    - SSE：通过 HTTP 端点通信，适用于远程连接
    """

    def __init__(
        self,
        tool_registry: Any,  # ToolRegistry
        server_name: str = "codepilot",
        server_version: str = "0.1.0",
    ) -> None:
        self.tool_registry = tool_registry
        self.server_name = server_name
        self.server_version = server_version
        self._server: Any = None

    def _create_server(self) -> Any:
        """创建 MCP 服务器实例。"""
        try:
            from mcp.server import Server
            from mcp.server.models import InitializationOptions
        except ImportError:
            raise ImportError(
                "MCP 依赖未安装。请运行: pip install mcp>=1.27"
            )

        server = Server(self.server_name)

        @server.list_tools()
        async def list_tools() -> list[Any]:
            from mcp.types import Tool as MCPTool

            tools = []
            for tool in self.tool_registry.list_tools():
                params = tool.get_parameters() if hasattr(tool, "get_parameters") else {}
                if not isinstance(params, dict):
                    params = {"type": "object", "properties": {}}
                if "type" not in params:
                    params = {
                        "type": "object",
                        "properties": params.get("properties", {}),
                        **{k: v for k, v in params.items() if k != "properties"},
                    }

                mcp_tool = MCPTool(
                    name=tool.name,
                    description=tool.description,
                    inputSchema=params,
                )
                tools.append(mcp_tool)
            return tools

        @server.call_tool()
        async def call_tool(name: str, arguments: dict[str, Any] | None) -> list[Any]:
            from mcp.types import TextContent

            try:
                tool = self.tool_registry.get(name)
                if tool is None:
                    raise ValueError(f"未知工具: {name}")

                result = await tool.execute(arguments or {})
                if result.success:
                    return [TextContent(type="text", text=str(result.data or ""))]
                else:
                    return [TextContent(type="text", text=str(result.error or "执行失败"))]
            except Exception as e:
                logger.error("MCP 工具调用失败", tool=name, error=str(e))
                raise

        self._server = server
        return server

    async def run_stdio(self) -> None:
        """通过 stdio 传输运行 MCP 服务器（适配 Claude Desktop）。"""
        self._create_server()
        try:
            from mcp.server.stdio import stdio_server
        except ImportError:
            raise ImportError("MCP stdio 传输不可用")

        async with stdio_server() as (read_stream, write_stream):
            await self._server.run(
                read_stream, write_stream, self._server.create_initialization_options()
            )

    async def run_sse(self, host: str = "127.0.0.1", port: int = 8080) -> None:
        """通过 SSE（HTTP）传输运行 MCP 服务器。"""
        self._create_server()
        try:
            from mcp.server.sse import SseServerTransport
            from starlette.applications import Starlette
            from starlette.routing import Route
        except ImportError:
            raise ImportError("MCP SSE 传输需要 starlette: pip install starlette")

        sse = SseServerTransport("/messages/")

        async def handle_sse(request):
            async with sse.connect_sse(
                request.scope, request.receive, request._send
            ) as streams:
                await self._server.run(
                    streams[0],
                    streams[1],
                    self._server.create_initialization_options(),
                )

        async def handle_messages(request):
            await sse.handle_post_message(
                request.scope, request.receive, request._send
            )

        app = Starlette(
            routes=[
                Route("/sse", endpoint=handle_sse),
                Route("/messages/", endpoint=handle_messages, methods=["POST"]),
            ]
        )

        import uvicorn

        logger.info("MCP SSE 服务器启动", host=host, port=port)
        config = uvicorn.Config(app, host=host, port=port, log_level="info")
        server = uvicorn.Server(config)
        await server.serve()
