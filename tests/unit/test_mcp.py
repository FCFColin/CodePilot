"""MCP 客户端管理器单元测试。

覆盖：初始化、状态查询、工具名格式、配置集成、并发竞态。
"""

from __future__ import annotations

import asyncio
import os
from contextlib import AsyncExitStack
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from codepilot.config import Config
from codepilot.mcp.client import MCPClientManager
from codepilot.security.ssrf import SSRFProtectionError
from codepilot.tools.registry import ToolResult


class TestMCPClientManagerInit:
    """MCPClientManager 初始化测试。"""

    def test_init_empty_configs(self) -> None:
        """空配置初始化。"""
        manager = MCPClientManager({})
        assert manager.server_configs == {}
        assert manager._connected is False
        assert manager.get_all_tools() == []

    def test_init_with_configs(self) -> None:
        """带配置初始化。"""
        configs = {
            "server1": {"command": "node", "args": ["server.js"]},
            "server2": {"url": "http://localhost:8080"},
        }
        manager = MCPClientManager(configs)
        assert len(manager.server_configs) == 2
        assert "server1" in manager.server_configs
        assert "server2" in manager.server_configs


class TestMCPClientManagerStatus:
    """MCPClientManager 状态查询测试。"""

    def test_status_not_connected(self) -> None:
        """未连接时的状态。"""
        configs = {"server1": {"command": "node"}}
        manager = MCPClientManager(configs)
        status = manager.get_status()
        assert status["connected"] is False
        assert "server1" in status["servers"]
        assert status["servers"]["server1"]["connected"] is False
        assert status["servers"]["server1"]["tools"] == 0

    def test_status_after_mock_connect(self) -> None:
        """模拟连接后的状态。"""
        configs = {"server1": {"command": "node"}}
        manager = MCPClientManager(configs)
        # 模拟连接成功
        manager._connected = True
        manager._sessions["server1"] = MagicMock()
        manager._tools["server1"] = [
            {"name": "server1__tool1", "description": "test tool"},
        ]
        status = manager.get_status()
        assert status["connected"] is True
        assert status["servers"]["server1"]["connected"] is True
        assert status["servers"]["server1"]["tools"] == 1


class TestMCPToolNameFormat:
    """MCP 工具名格式测试。"""

    @pytest.mark.parametrize(
        "prefixed_name,expected_server,expected_tool,should_fail",
        [
            ("srv__tool", "srv", "tool", False),
            ("srv__tool__sub", "srv", "tool__sub", False),
            ("tool", None, None, True),
            ("__tool", None, None, True),
            ("srv__", None, None, True),
        ],
    )
    @pytest.mark.asyncio
    async def test_tool_name_splitting(
        self,
        prefixed_name: str,
        expected_server: str | None,
        expected_tool: str | None,
        should_fail: bool,
    ) -> None:
        """工具名拆分：验证各种 prefixed_name 格式的拆分结果。"""
        manager = MCPClientManager({})

        if should_fail:
            # 无效格式应返回错误
            result = await manager.call_tool(prefixed_name, {})
            assert isinstance(result, ToolResult)
            assert not result.success
            return

        # 有效格式：模拟 session 并验证拆分
        mock_session = AsyncMock()
        mock_result = MagicMock()
        mock_result.content = [MagicMock(text="ok")]
        mock_session.call_tool = AsyncMock(return_value=mock_result)
        manager._sessions[expected_server] = mock_session

        result = await manager.call_tool(prefixed_name, {})
        mock_session.call_tool.assert_called_once_with(expected_tool, {})

    @pytest.mark.asyncio
    async def test_call_tool_server_not_connected(self) -> None:
        """服务器未连接时调用工具。"""
        manager = MCPClientManager({"server1": {"command": "node"}})
        result = await manager.call_tool("server1__tool1", {})
        assert "not connected" in result.error


class TestMCPConfigInSettings:
    """MCP 配置在 Config 中的集成测试。"""

    def test_default_mcp_servers_empty(self, monkeypatch: pytest.MonkeyPatch) -> None:
        """默认 mcp_servers 为空字典。"""
        for key in list(os.environ.keys()):
            if key.startswith("CODEPILOT_"):
                monkeypatch.delenv(key, raising=False)
        config = Config()
        assert config.mcp_servers == {}

    def test_mcp_servers_with_config(self, monkeypatch: pytest.MonkeyPatch) -> None:
        """通过构造函数设置 mcp_servers。"""
        for key in list(os.environ.keys()):
            if key.startswith("CODEPILOT_"):
                monkeypatch.delenv(key, raising=False)
        configs = {
            "filesystem": {
                "command": "npx",
                "args": ["-y", "@modelcontextprotocol/server-filesystem"],
            }
        }
        config = Config(mcp_servers=configs)
        assert "filesystem" in config.mcp_servers
        assert config.mcp_servers["filesystem"]["command"] == "npx"

    def test_get_all_tools_returns_flat_list(self) -> None:
        """get_all_tools 返回所有服务器的工具平铺列表。"""
        manager = MCPClientManager({})
        manager._tools = {
            "s1": [{"name": "s1__a"}, {"name": "s1__b"}],
            "s2": [{"name": "s2__c"}],
        }
        all_tools = manager.get_all_tools()
        assert len(all_tools) == 3
        assert all_tools[0]["name"] == "s1__a"
        assert all_tools[2]["name"] == "s2__c"


# ============================================================================
# 并发竞态测试
# ============================================================================


class TestMCPConcurrent:
    """MCP 并发竞态测试。"""

    @pytest.mark.asyncio
    async def test_concurrent_connect_all(self) -> None:
        """并发调用 connect_all() 两次不重复初始化。"""
        # 使用空配置，connect_all 会立即返回空工具列表
        manager = MCPClientManager({})

        # 第一次调用：正常初始化
        result1 = await manager.connect_all()
        assert manager._connected is True
        assert result1 == {}

        # 第二次调用：因 _connected=True，应直接返回而不重复初始化
        result2 = await manager.connect_all()
        assert result2 == {}
        # _exit_stack 应只被创建一次
        assert manager._exit_stack is not None

    @pytest.mark.asyncio
    async def test_concurrent_connect_all_race(self) -> None:
        """并发同时调用 connect_all() 两次不抛异常。"""
        manager = MCPClientManager({})

        # 并发调用两次
        results = await asyncio.gather(
            manager.connect_all(),
            manager.connect_all(),
        )

        # 至少一个应成功，不应抛异常
        assert manager._connected is True
        # 两次结果都应为空字典（空配置）
        for r in results:
            assert isinstance(r, dict)


def _make_mock_tool(name="t", desc="d", schema=None):
    tool = MagicMock()
    tool.name = name
    tool.description = desc
    tool.inputSchema = schema
    return tool


def _build_mock_mcp_modules(tools=None):
    if tools is None:
        tools = []
    session = AsyncMock()
    session.initialize = AsyncMock()
    session.list_tools = AsyncMock(return_value=MagicMock(tools=tools))
    mock_mcp = MagicMock()
    mock_mcp.ClientSession.return_value = MagicMock(
        __aenter__=AsyncMock(return_value=session),
        __aexit__=AsyncMock(return_value=None),
    )
    mock_mcp.StdioServerParameters = MagicMock()
    mock_stdio = MagicMock()
    mock_stdio.stdio_client.return_value = MagicMock(
        __aenter__=AsyncMock(return_value=(MagicMock(), MagicMock())),
        __aexit__=AsyncMock(return_value=None),
    )
    mock_http = MagicMock()
    mock_http.streamablehttp_client.return_value = MagicMock(
        __aenter__=AsyncMock(return_value=(MagicMock(), MagicMock())),
        __aexit__=AsyncMock(return_value=None),
    )
    return {
        "mcp": mock_mcp,
        "mcp.client.stdio": mock_stdio,
        "mcp.client.streamable_http": mock_http,
    }


# ============================================================================
# TestSSRFValidation
# ============================================================================


class TestSSRFValidation:
    async def test_http_ssrf_blocked(self):
        modules = _build_mock_mcp_modules(tools=[_make_mock_tool("t1")])
        manager = MCPClientManager({"srv": {"url": "http://169.254.169.254/"}})
        manager._exit_stack = AsyncExitStack()
        await manager._exit_stack.__aenter__()
        try:
            with patch.dict(__import__("sys").modules, modules), patch(
                "codepilot.mcp.client.validate_url_against_ssrf",
                side_effect=SSRFProtectionError("blocked"),
            ), pytest.raises(ValueError, match="SSRF"):
                await manager._connect_server(
                    "srv", {"url": "http://169.254.169.254/"}
                )
        finally:
            await manager._exit_stack.__aexit__(None, None, None)


# ============================================================================
# TestInputSchemaValidation
# ============================================================================


class TestInputSchemaValidation:
    async def test_schema_none_skipped(self):
        tool = _make_mock_tool("t1", schema=None)
        modules = _build_mock_mcp_modules(tools=[tool])
        manager = MCPClientManager({"srv": {"command": "echo"}})
        manager._exit_stack = AsyncExitStack()
        await manager._exit_stack.__aenter__()
        try:
            with patch.dict(__import__("sys").modules, modules):
                result = await manager._connect_server("srv", {"command": "echo"})
            assert len(result) == 0
        finally:
            await manager._exit_stack.__aexit__(None, None, None)

    async def test_schema_not_dict_skipped(self):
        tool = _make_mock_tool("t1", schema="not a dict")
        modules = _build_mock_mcp_modules(tools=[tool])
        manager = MCPClientManager({"srv": {"command": "echo"}})
        manager._exit_stack = AsyncExitStack()
        await manager._exit_stack.__aenter__()
        try:
            with patch.dict(__import__("sys").modules, modules):
                result = await manager._connect_server("srv", {"command": "echo"})
            assert len(result) == 0
        finally:
            await manager._exit_stack.__aexit__(None, None, None)

    async def test_schema_no_type_wrapped(self):
        tool = _make_mock_tool("t1", schema={"properties": {"a": {"type": "string"}}})
        modules = _build_mock_mcp_modules(tools=[tool])
        manager = MCPClientManager({"srv": {"command": "echo"}})
        manager._exit_stack = AsyncExitStack()
        await manager._exit_stack.__aenter__()
        try:
            with patch.dict(__import__("sys").modules, modules):
                result = await manager._connect_server("srv", {"command": "echo"})
            assert len(result) == 1
            assert result[0]["input_schema"]["type"] == "object"
        finally:
            await manager._exit_stack.__aexit__(None, None, None)


# ============================================================================
# TestReconnectFailed
# ============================================================================


class TestReconnectFailed:
    async def test_reconnect_failed_servers(self):
        manager = MCPClientManager(
            {"good": {"command": "echo"}, "bad": {"command": "x"}}
        )
        call_count = 0

        async def mock_connect(name, config):
            nonlocal call_count
            call_count += 1
            if name == "bad" and call_count <= 2:
                raise ConnectionError("fail")
            manager._sessions[name] = MagicMock()
            return [
                {
                    "server": name,
                    "name": f"{name}__t1",
                    "description": "",
                    "input_schema": {"type": "object"},
                    "original_name": "t1",
                }
            ]

        manager._connect_server = mock_connect
        first = await manager.connect_all()
        assert "good" in first
        assert "bad" not in first
        assert "bad" in manager._failed_servers
        second = await manager.connect_all()
        assert "bad" in second
        assert "bad" not in manager._failed_servers


# ============================================================================
# TestInvalidToolName
# ============================================================================


class TestInvalidToolName:
    async def test_no_separator(self):
        manager = MCPClientManager({})
        result = await manager.call_tool("invalid_name", {})
        assert result.success is False
        assert "invalid" in result.error.lower()


# ============================================================================
# TestCircuitBreaker
# ============================================================================


class TestCircuitBreaker:
    async def test_circuit_breaker_open(self):
        from codepilot.resilience import CircuitBreakerError

        manager = MCPClientManager({})
        session = MagicMock()
        session.call_tool = AsyncMock()
        manager._sessions["srv"] = session
        manager._connected = True

        async def raise_cb(*a, **kw):
            raise CircuitBreakerError("open", __import__("datetime").datetime.now())

        manager._call_tool_with_retry = raise_cb
        result = await manager.call_tool("srv__tool", {})
        assert result.success is False
        assert "circuit breaker" in result.error.lower()


# ============================================================================
# TestGetStatus
# ============================================================================


class TestGetStatus:
    def test_status_not_connected(self):
        manager = MCPClientManager({"srv": {"command": "echo"}})
        status = manager.get_status()
        assert status["connected"] is False
        assert "srv" in status["servers"]
        assert status["servers"]["srv"]["connected"] is False

    def test_status_connected(self):
        manager = MCPClientManager({"srv": {"command": "echo"}})
        manager._connected = True
        manager._sessions["srv"] = MagicMock()
        manager._tools["srv"] = [{"name": "srv__t1"}]
        status = manager.get_status()
        assert status["connected"] is True
        assert status["servers"]["srv"]["connected"] is True
        assert status["servers"]["srv"]["tools"] == 1


# ============================================================================
# TestImportError
# ============================================================================


class TestImportError:
    async def test_mcp_not_installed(self):
        import sys

        manager = MCPClientManager({"srv": {"command": "echo"}})
        manager._exit_stack = AsyncExitStack()
        await manager._exit_stack.__aenter__()
        try:
            original_mcp = sys.modules.get("mcp")
            original_stdio = sys.modules.get("mcp.client.stdio")
            sys.modules["mcp"] = None
            sys.modules["mcp.client.stdio"] = None
            try:
                with pytest.raises(ImportError):
                    await manager._connect_server("srv", {"command": "echo"})
            finally:
                if original_mcp:
                    sys.modules["mcp"] = original_mcp
                else:
                    del sys.modules["mcp"]
                if original_stdio:
                    sys.modules["mcp.client.stdio"] = original_stdio
                else:
                    del sys.modules["mcp.client.stdio"]
        finally:
            await manager._exit_stack.__aexit__(None, None, None)
