"""MCP 客户端管理器单元测试（补充覆盖）。

覆盖 connect_all、call_tool、disconnect_all、get_all_tools、_connect_server 的核心路径，
包括多服务器连接、部分失败、超时、重试、异常响应、传输层等场景。
与 test_mcp.py 互补，不重复测试初始化、状态查询、工具名格式等已覆盖内容。
"""

from __future__ import annotations

import sys
from contextlib import AsyncExitStack
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from codepilot.mcp.client import MCPClientManager
from codepilot.tools.registry import ToolResult

# ============================================================================
# 辅助函数
# ============================================================================


def _make_tool_entry(server: str, tool_name: str) -> dict[str, Any]:
    """构造 MCP 工具描述条目。"""
    return {
        "server": server,
        "name": f"{server}__{tool_name}",
        "description": f"Tool {tool_name} on {server}",
        "input_schema": {"type": "object", "properties": {}},
        "original_name": tool_name,
    }


def _make_mock_session() -> MagicMock:
    """构造模拟 MCP session。"""
    return MagicMock()


def _make_tool_result(text: str) -> MagicMock:
    """构造模拟工具调用结果（含 text 内容）。"""
    result = MagicMock()
    result.content = [MagicMock(text=text)]
    return result


def _install_mock_connect(
    manager: MCPClientManager, fail_servers: set[str] | None = None
) -> None:
    """为 manager 安装 mock _connect_server。

    Args:
        manager: MCPClientManager 实例。
        fail_servers: 应连接失败的服务器名集合；None 表示全部成功。
    """
    fail = fail_servers or set()

    async def mock_connect(name: str, config: dict[str, Any]) -> list[dict[str, Any]]:
        if name in fail:
            raise ConnectionError(f"connection refused: {name}")
        manager._sessions[name] = _make_mock_session()
        return [_make_tool_entry(name, "tool1"), _make_tool_entry(name, "tool2")]

    manager._connect_server = mock_connect  # type: ignore[method-assign]


def _make_async_cm(return_value: Any) -> MagicMock:
    """构造模拟异步上下文管理器。"""
    cm = MagicMock()
    cm.__aenter__ = AsyncMock(return_value=return_value)
    cm.__aexit__ = AsyncMock(return_value=None)
    return cm


def _build_mock_mcp_modules(tools: list[Any] | None = None) -> dict[str, MagicMock]:
    """构建 mock mcp 模块字典，用于 patch.dict(sys.modules)。

    Args:
        tools: session.list_tools() 返回的工具列表（MagicMock 对象）。

    Returns:
        模块名字到 MagicMock 的映射，包含 mcp 等。
    """
    if tools is None:
        tools = []

    mock_session = AsyncMock()
    mock_session.initialize = AsyncMock()
    mock_session.list_tools = AsyncMock(return_value=MagicMock(tools=tools))

    mock_mcp = MagicMock()
    mock_mcp.ClientSession.return_value = _make_async_cm(mock_session)
    mock_mcp.StdioServerParameters = MagicMock()

    mock_stdio = MagicMock()
    mock_stdio.stdio_client.return_value = _make_async_cm((MagicMock(), MagicMock()))

    mock_http = MagicMock()
    mock_http.streamablehttp_client.return_value = _make_async_cm(
        (MagicMock(), MagicMock())
    )

    return {
        "mcp": mock_mcp,
        "mcp.client.stdio": mock_stdio,
        "mcp.client.streamable_http": mock_http,
    }


def _make_mock_tool(
    name: str = "search", description: str = "Search tool"
) -> MagicMock:
    """构造模拟 MCP 工具定义。"""
    tool = MagicMock()
    tool.name = name
    tool.description = description
    tool.inputSchema = {"type": "object", "properties": {}}
    return tool


# ============================================================================
# connect_all 测试
# ============================================================================


class TestConnectAll:
    """connect_all 多服务器连接测试。"""

    async def test_connect_all_multiple_servers(self) -> None:
        """连接多个服务器全部成功，返回所有工具。"""
        manager = MCPClientManager(
            {
                "server_a": {"command": "echo"},
                "server_b": {"url": "http://localhost:8080"},
            }
        )
        _install_mock_connect(manager)

        tools = await manager.connect_all()

        assert manager._connected is True
        assert set(tools.keys()) == {"server_a", "server_b"}
        assert len(tools["server_a"]) == 2
        assert len(tools["server_b"]) == 2
        assert "server_a" in manager._sessions
        assert "server_b" in manager._sessions
        # 工具名前缀正确
        assert tools["server_a"][0]["name"] == "server_a__tool1"
        assert tools["server_b"][0]["name"] == "server_b__tool1"

    async def test_connect_all_partial_failure(self) -> None:
        """部分服务器连接失败，其他成功，不阻断整体流程。"""
        manager = MCPClientManager(
            {
                "good": {"command": "echo"},
                "bad": {"command": "nonexistent"},
            }
        )
        _install_mock_connect(manager, fail_servers={"bad"})

        tools = await manager.connect_all()

        assert manager._connected is True
        assert "good" in tools
        assert "bad" not in tools
        assert "good" in manager._sessions
        assert "bad" not in manager._sessions

    async def test_connect_all_all_fail(self) -> None:
        """所有服务器连接失败，仍标记为已连接，返回空工具字典。"""
        manager = MCPClientManager(
            {
                "bad1": {"command": "nonexistent1"},
                "bad2": {"command": "nonexistent2"},
            }
        )
        _install_mock_connect(manager, fail_servers={"bad1", "bad2"})

        tools = await manager.connect_all()

        assert manager._connected is True
        assert tools == {}
        assert len(manager._sessions) == 0

    async def test_connect_all_already_connected_returns_cache(self) -> None:
        """已连接时直接返回缓存工具，不重复连接。"""
        manager = MCPClientManager({"srv": {"command": "echo"}})
        _install_mock_connect(manager)

        first = await manager.connect_all()
        second = await manager.connect_all()

        assert first is second  # 同一对象引用


# ============================================================================
# call_tool 测试
# ============================================================================


class TestCallTool:
    """call_tool 工具调用测试。"""

    async def test_call_tool_success(self) -> None:
        """成功调用返回 ToolResult(success=True) 且包含结果文本与元数据。"""
        manager = MCPClientManager({})
        session = _make_mock_session()
        session.call_tool = AsyncMock(return_value=_make_tool_result("hello world"))
        manager._sessions["srv"] = session
        manager._connected = True

        result = await manager.call_tool("srv__greet", {"name": "test"})

        assert isinstance(result, ToolResult)
        assert result.success is True
        assert result.data == "hello world"
        assert result.metadata is not None
        assert result.metadata["server"] == "srv"
        assert result.metadata["tool"] == "greet"
        session.call_tool.assert_called_once_with("greet", {"name": "test"})

    async def test_call_tool_success_no_content(self) -> None:
        """工具返回空内容时返回成功标记文本。"""
        manager = MCPClientManager({})
        session = _make_mock_session()
        empty_result = MagicMock()
        empty_result.content = []
        session.call_tool = AsyncMock(return_value=empty_result)
        manager._sessions["srv"] = session
        manager._connected = True

        result = await manager.call_tool("srv__tool", {})

        assert result.success is True
        assert "no output" in result.data.lower()

    async def test_call_tool_failure_generic_exception(self) -> None:
        """通用异常返回 ToolResult(success=False) 且包含错误信息。"""
        manager = MCPClientManager({})
        manager._sessions["srv"] = _make_mock_session()
        manager._connected = True

        async def raise_runtime(session: Any, name: str, args: dict[str, Any]) -> Any:
            raise RuntimeError("unexpected error")

        manager._call_tool_with_retry = raise_runtime  # type: ignore[method-assign]

        result = await manager.call_tool("srv__tool", {})

        assert result.success is False
        assert "unexpected error" in result.error

    async def test_call_tool_timeout(self) -> None:
        """超时返回失败结果，不抛异常，错误信息含超时阈值。"""
        manager = MCPClientManager({}, call_timeout=0.05)
        manager._sessions["srv"] = _make_mock_session()
        manager._connected = True

        async def raise_timeout(session: Any, name: str, args: dict[str, Any]) -> Any:
            raise TimeoutError()

        manager._call_tool_with_retry = raise_timeout  # type: ignore[method-assign]

        result = await manager.call_tool("srv__slow_tool", {})

        assert result.success is False
        assert "timed out" in result.error
        assert "0.05s" in result.error

    async def test_call_tool_retry_then_success(self) -> None:
        """可重试异常（ConnectionError）后 tenacity 重试，第二次成功。

        patch asyncio.sleep 避免 tenacity wait_exponential 的真实等待。
        """
        manager = MCPClientManager({}, call_timeout=5.0)
        session = _make_mock_session()
        call_count = 0

        async def flaky_call_tool(name: str, args: dict[str, Any]) -> Any:
            nonlocal call_count
            call_count += 1
            if call_count == 1:
                raise ConnectionError("network blip")
            return _make_tool_result("recovered")

        session.call_tool = flaky_call_tool
        manager._sessions["srv"] = session
        manager._connected = True

        async def _no_sleep(seconds: float) -> None:
            return None

        with patch("asyncio.sleep", _no_sleep):
            result = await manager.call_tool("srv__tool", {})

        assert call_count == 2  # 第一次失败，第二次成功
        assert result.success is True
        assert "recovered" in result.data

    async def test_call_tool_retry_exhausted(self) -> None:
        """持续可重试异常，重试耗尽后返回失败结果。

        tenacity stop_after_attempt(2) 最多尝试 2 次。
        """
        manager = MCPClientManager({}, call_timeout=5.0)
        session = _make_mock_session()
        call_count = 0

        async def always_fail(name: str, args: dict[str, Any]) -> Any:
            nonlocal call_count
            call_count += 1
            raise ConnectionError("persistent failure")

        session.call_tool = always_fail
        manager._sessions["srv"] = session
        manager._connected = True

        async def _no_sleep(seconds: float) -> None:
            return None

        with patch("asyncio.sleep", _no_sleep):
            result = await manager.call_tool("srv__tool", {})

        assert call_count == 2  # stop_after_attempt(2)
        assert result.success is False
        assert "persistent failure" in result.error

    async def test_call_tool_manager_not_connected(self) -> None:
        """管理器未连接任何服务器时调用工具返回失败。"""
        manager = MCPClientManager({"srv": {"command": "echo"}})
        # 未调用 connect_all，_sessions 为空

        result = await manager.call_tool("srv__tool", {})

        assert result.success is False
        assert "not connected" in result.error


# ============================================================================
# disconnect_all 测试
# ============================================================================


class TestDisconnectAll:
    """disconnect_all 清理测试。"""

    async def test_disconnect_cleans_up_all_connections(self) -> None:
        """断开后清理所有 session、工具、连接状态、exit_stack。"""
        manager = MCPClientManager(
            {
                "srv_a": {"command": "echo"},
                "srv_b": {"url": "http://localhost:8080"},
            }
        )
        _install_mock_connect(manager)

        await manager.connect_all()
        assert manager._connected is True
        assert len(manager._sessions) == 2
        assert len(manager._tools) == 2
        assert manager._exit_stack is not None

        await manager.disconnect_all()

        assert manager._connected is False
        assert len(manager._sessions) == 0
        assert len(manager._tools) == 0
        assert manager._exit_stack is None
        assert manager.get_all_tools() == []

    async def test_disconnect_without_connect(self) -> None:
        """未连接时调用 disconnect_all 不抛异常。"""
        manager = MCPClientManager({"srv": {"command": "echo"}})

        await manager.disconnect_all()  # 不应抛异常

        assert manager._connected is False
        assert manager._exit_stack is None

    async def test_disconnect_after_partial_failure(self) -> None:
        """部分连接失败后断开，清理已成功的连接。"""
        manager = MCPClientManager(
            {
                "good": {"command": "echo"},
                "bad": {"command": "nonexistent"},
            }
        )
        _install_mock_connect(manager, fail_servers={"bad"})

        await manager.connect_all()
        assert "good" in manager._sessions

        await manager.disconnect_all()

        assert len(manager._sessions) == 0
        assert manager._connected is False


# ============================================================================
# get_all_tools (list_tools) 测试
# ============================================================================


class TestGetAllTools:
    """get_all_tools 工具列表测试。"""

    def test_get_all_tools_returns_tool_definitions(self) -> None:
        """已连接时返回所有服务器的工具定义平铺列表。"""
        manager = MCPClientManager({})
        manager._tools = {
            "srv_a": [
                _make_tool_entry("srv_a", "tool1"),
                _make_tool_entry("srv_a", "tool2"),
            ],
            "srv_b": [
                _make_tool_entry("srv_b", "tool3"),
            ],
        }

        all_tools = manager.get_all_tools()

        assert len(all_tools) == 3
        names = [t["name"] for t in all_tools]
        assert "srv_a__tool1" in names
        assert "srv_a__tool2" in names
        assert "srv_b__tool3" in names
        # 验证工具定义结构完整
        for tool in all_tools:
            assert "server" in tool
            assert "name" in tool
            assert "description" in tool
            assert "input_schema" in tool
            assert "original_name" in tool

    def test_get_all_tools_when_not_connected(self) -> None:
        """未连接时返回空列表。"""
        manager = MCPClientManager({"srv": {"command": "echo"}})

        result = manager.get_all_tools()

        assert result == []

    def test_get_all_tools_after_disconnect(self) -> None:
        """断开后返回空列表。"""
        manager = MCPClientManager({})
        manager._tools = {"srv": [_make_tool_entry("srv", "tool1")]}

        # 模拟 disconnect 后的状态
        manager._tools.clear()

        assert manager.get_all_tools() == []


# ============================================================================
# 异常响应测试
# ============================================================================


class TestMalformedResponse:
    """异常/畸形响应测试。"""

    async def test_response_content_is_none(self) -> None:
        """响应 content 为 None 时返回"无输出"成功标记。"""
        manager = MCPClientManager({})
        session = _make_mock_session()
        result_with_none = MagicMock()
        result_with_none.content = None
        session.call_tool = AsyncMock(return_value=result_with_none)
        manager._sessions["srv"] = session
        manager._connected = True

        result = await manager.call_tool("srv__tool", {})

        assert result.success is True
        assert "no output" in result.data.lower()

    async def test_response_content_items_without_text(self) -> None:
        """content 项无 text 属性时返回空字符串成功结果。"""
        manager = MCPClientManager({})
        session = _make_mock_session()
        # SimpleNamespace 无 text 属性
        malformed_result = MagicMock()
        malformed_result.content = [SimpleNamespace(type="image")]
        session.call_tool = AsyncMock(return_value=malformed_result)
        manager._sessions["srv"] = session
        manager._connected = True

        result = await manager.call_tool("srv__tool", {})

        assert result.success is True
        assert result.data == ""

    async def test_response_content_not_iterable(self) -> None:
        """content 不可迭代时返回失败结果（被 except Exception 捕获）。"""
        manager = MCPClientManager({})
        session = _make_mock_session()
        malformed_result = MagicMock()
        malformed_result.content = 12345  # 整数不可迭代
        session.call_tool = AsyncMock(return_value=malformed_result)
        manager._sessions["srv"] = session
        manager._connected = True

        result = await manager.call_tool("srv__tool", {})

        assert result.success is False
        assert "Error calling MCP tool" in result.error

    async def test_response_mixed_content(self) -> None:
        """混合内容：部分有 text，部分无 text，只拼接有 text 的项。"""
        manager = MCPClientManager({})
        session = _make_mock_session()
        mixed_result = MagicMock()
        mixed_result.content = [
            MagicMock(text="hello"),
            SimpleNamespace(type="image"),  # 无 text
            MagicMock(text="world"),
        ]
        session.call_tool = AsyncMock(return_value=mixed_result)
        manager._sessions["srv"] = session
        manager._connected = True

        result = await manager.call_tool("srv__tool", {})

        assert result.success is True
        assert result.data == "hello\nworld"


# ============================================================================
# _connect_server 传输层测试
# ============================================================================


class TestConnectServerTransport:
    """_connect_server 传输层测试，覆盖 stdio/HTTP 路径与配置校验。"""

    async def test_connect_server_stdio_transport(self) -> None:
        """stdio 传输：通过 command/args 建立连接并返回工具列表。"""
        mock_tool = _make_mock_tool("search", "Search files")
        modules = _build_mock_mcp_modules(tools=[mock_tool])

        manager = MCPClientManager({"srv": {"command": "echo", "args": ["hi"]}})
        manager._exit_stack = AsyncExitStack()
        await manager._exit_stack.__aenter__()

        try:
            with patch.dict(sys.modules, modules):
                tools = await manager._connect_server(
                    "srv", {"command": "echo", "args": ["hi"]}
                )

            assert len(tools) == 1
            assert tools[0]["name"] == "srv__search"
            assert tools[0]["description"] == "Search files"
            assert tools[0]["original_name"] == "search"
            assert tools[0]["server"] == "srv"
            assert "srv" in manager._sessions
        finally:
            await manager._exit_stack.__aexit__(None, None, None)

    async def test_connect_server_http_transport(self) -> None:
        """HTTP 传输：通过 url 建立连接并返回工具列表。"""
        mock_tool = _make_mock_tool("fetch", "Fetch URL")
        modules = _build_mock_mcp_modules(tools=[mock_tool])

        manager = MCPClientManager({"srv": {"url": "http://localhost:8080"}})
        manager._exit_stack = AsyncExitStack()
        await manager._exit_stack.__aenter__()

        try:
            with (
                patch.dict(sys.modules, modules),
                patch("codepilot.mcp.client.validate_url_against_ssrf"),
            ):
                tools = await manager._connect_server(
                    "srv", {"url": "http://localhost:8080"}
                )

            assert len(tools) == 1
            assert tools[0]["name"] == "srv__fetch"
            assert tools[0]["original_name"] == "fetch"
            assert "srv" in manager._sessions
            # 验证 streamablehttp_client 被调用
            modules[
                "mcp.client.streamable_http"
            ].streamablehttp_client.assert_called_once_with("http://localhost:8080")
        finally:
            await manager._exit_stack.__aexit__(None, None, None)

    async def test_connect_server_missing_command_and_url(self) -> None:
        """配置缺少 command 和 url 时抛出 ValueError。"""
        # 需先 mock mcp 模块使 import 成功，才能到达配置校验分支
        modules = _build_mock_mcp_modules()
        manager = MCPClientManager({"srv": {}})
        manager._exit_stack = AsyncExitStack()
        await manager._exit_stack.__aenter__()

        try:
            with (
                patch.dict(sys.modules, modules),
                pytest.raises(ValueError, match="缺少 command 或 url"),
            ):
                await manager._connect_server("srv", {})
        finally:
            await manager._exit_stack.__aexit__(None, None, None)

    async def test_connect_server_stdio_env_var_replacement(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """stdio 传输：${VAR} 格式环境变量被正确替换。"""
        monkeypatch.setenv("MCP_TEST_VAR", "replaced_value")
        mock_tool = _make_mock_tool("tool1")
        modules = _build_mock_mcp_modules(tools=[mock_tool])

        manager = MCPClientManager({})
        manager._exit_stack = AsyncExitStack()
        await manager._exit_stack.__aenter__()

        try:
            config = {
                "command": "echo",
                "env": {"MY_VAR": "${MCP_TEST_VAR}"},
            }
            with patch.dict(sys.modules, modules):
                await manager._connect_server("srv", config)

            # 验证 StdioServerParameters 收到的 env 中 ${MCP_TEST_VAR} 已被替换
            call_kwargs = modules["mcp"].StdioServerParameters.call_args
            env = call_kwargs.kwargs.get("env") or call_kwargs.args[2]
            assert env["MY_VAR"] == "replaced_value"
        finally:
            await manager._exit_stack.__aexit__(None, None, None)
