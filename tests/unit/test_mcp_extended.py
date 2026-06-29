from __future__ import annotations

from contextlib import AsyncExitStack
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from codepilot.mcp.client import MCPClientManager
from codepilot.security.ssrf import SSRFProtectionError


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


class TestInvalidToolName:
    async def test_no_separator(self):
        manager = MCPClientManager({})
        result = await manager.call_tool("invalid_name", {})
        assert result.success is False
        assert "invalid" in result.error.lower()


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
