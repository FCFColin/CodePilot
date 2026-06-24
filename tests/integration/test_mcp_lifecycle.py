"""MCP 连接生命周期集成测试。

验证 MCPClientManager 的连接、断开、工具调用超时与重试行为。
通过 mock MCP session 隔离外部依赖，不启动真实 MCP 服务器。
"""

from __future__ import annotations

from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest

from codepilot.mcp.client import MCPClientManager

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
    """构造模拟工具调用结果。"""
    result = MagicMock()
    result.content = [MagicMock(text=text)]
    return result


# ============================================================================
# 连接与断开测试
# ============================================================================


@pytest.mark.integration
class TestMCPConnectDisconnect:
    """MCP 连接与断开生命周期测试。"""

    async def test_connect_all_and_disconnect(self) -> None:
        """连接所有服务器后状态为已连接，断开后为未连接。"""
        manager = MCPClientManager(
            server_configs={"test_server": {"command": "echo"}},
            call_timeout=5.0,
        )

        # Mock _connect_server 避免真实 MCP 连接
        async def mock_connect(
            name: str, config: dict[str, Any]
        ) -> list[dict[str, Any]]:
            manager._sessions[name] = _make_mock_session()
            return [_make_tool_entry(name, "tool1")]

        manager._connect_server = mock_connect

        # 连接
        tools = await manager.connect_all()
        assert "test_server" in tools
        assert len(tools["test_server"]) == 1
        assert tools["test_server"][0]["name"] == "test_server__tool1"

        status = manager.get_status()
        assert status["connected"] is True
        assert status["servers"]["test_server"]["connected"] is True
        assert status["servers"]["test_server"]["tools"] == 1

        # get_all_tools 返回扁平列表
        all_tools = manager.get_all_tools()
        assert len(all_tools) == 1
        assert all_tools[0]["name"] == "test_server__tool1"

        # 断开
        await manager.disconnect_all()
        status = manager.get_status()
        assert status["connected"] is False
        assert status["servers"]["test_server"]["connected"] is False
        assert manager.get_all_tools() == []

    async def test_connect_all_idempotent(self) -> None:
        """重复调用 connect_all 直接返回缓存工具，不重复连接。"""
        manager = MCPClientManager(
            server_configs={"srv": {"command": "echo"}},
        )

        connect_count = 0

        async def mock_connect(
            name: str, config: dict[str, Any]
        ) -> list[dict[str, Any]]:
            nonlocal connect_count
            connect_count += 1
            manager._sessions[name] = _make_mock_session()
            return [_make_tool_entry(name, "t")]

        manager._connect_server = mock_connect

        await manager.connect_all()
        await manager.connect_all()  # 第二次应直接返回缓存

        assert connect_count == 1

    async def test_connect_failure_does_not_block_others(self) -> None:
        """单个服务器连接失败不影响其他服务器。"""
        manager = MCPClientManager(
            server_configs={
                "good": {"command": "echo"},
                "bad": {"command": "nonexistent"},
            },
        )

        async def mock_connect(
            name: str, config: dict[str, Any]
        ) -> list[dict[str, Any]]:
            if name == "bad":
                raise ConnectionError("connection refused")
            manager._sessions[name] = _make_mock_session()
            return [_make_tool_entry(name, "tool1")]

        manager._connect_server = mock_connect

        tools = await manager.connect_all()

        # good 服务器连接成功
        assert "good" in tools
        assert "good" in manager._sessions
        # bad 服务器连接失败但不阻断
        assert "bad" not in tools
        assert "bad" not in manager._sessions
        assert manager.get_status()["connected"] is True


# ============================================================================
# 工具调用测试
# ============================================================================


@pytest.mark.integration
class TestMCPToolCall:
    """MCP 工具调用测试。"""

    async def test_call_tool_success(self) -> None:
        """正常调用工具返回结果文本。"""
        manager = MCPClientManager(server_configs={})
        session = _make_mock_session()
        session.call_tool = AsyncMock(return_value=_make_tool_result("hello world"))
        manager._sessions["srv"] = session
        manager._connected = True

        result = await manager.call_tool("srv__greet", {"name": "test"})
        assert result.success is True
        assert result.data == "hello world"
        session.call_tool.assert_called_once_with("greet", {"name": "test"})

    async def test_call_tool_no_content(self) -> None:
        """工具返回空内容时返回成功标记。"""
        manager = MCPClientManager(server_configs={})
        session = _make_mock_session()
        empty_result = MagicMock()
        empty_result.content = []
        session.call_tool = AsyncMock(return_value=empty_result)
        manager._sessions["srv"] = session
        manager._connected = True

        result = await manager.call_tool("srv__tool", {})
        assert result.success is True
        assert "successfully" in result.data.lower()

    async def test_call_tool_invalid_name_format(self) -> None:
        """工具名不含 __ 分隔符时返回错误。"""
        manager = MCPClientManager(server_configs={})
        result = await manager.call_tool("invalid_name", {})
        assert result.success is False
        assert "invalid" in result.error.lower()

    async def test_call_tool_server_not_connected(self) -> None:
        """服务器未连接时返回错误。"""
        manager = MCPClientManager(server_configs={})
        manager._connected = True
        result = await manager.call_tool("unknown__tool", {})
        assert result.success is False
        assert "not connected" in result.error

    async def test_tool_call_timeout(self) -> None:
        """工具调用超时后返回超时错误字符串，不抛异常。"""
        manager = MCPClientManager(
            server_configs={},
            call_timeout=0.05,
        )
        manager._sessions["srv"] = _make_mock_session()
        manager._connected = True

        # Mock _call_tool_with_retry 直接抛出 TimeoutError
        async def raise_timeout(session: Any, name: str, args: dict[str, Any]) -> Any:
            raise TimeoutError()

        manager._call_tool_with_retry = raise_timeout

        result = await manager.call_tool("srv__slow_tool", {})
        assert result.success is False
        assert "timed out" in result.error
        assert "0.05s" in result.error

    async def test_tool_call_handles_generic_exception(self) -> None:
        """工具调用抛出非超时异常时返回错误字符串。"""
        manager = MCPClientManager(server_configs={})
        manager._sessions["srv"] = _make_mock_session()
        manager._connected = True

        async def raise_runtime(session: Any, name: str, args: dict[str, Any]) -> Any:
            raise RuntimeError("unexpected error")

        manager._call_tool_with_retry = raise_runtime

        result = await manager.call_tool("srv__tool", {})
        assert result.success is False
        assert "unexpected error" in result.error


@pytest.mark.integration
@pytest.mark.slow
class TestMCPToolCallRetry:
    """MCP 工具调用重试测试（含 tenacity 实际重试等待）。"""

    async def test_retry_on_connection_error_then_success(self) -> None:
        """连接错误后 tenacity 重试，第二次调用成功。

        tenacity @retry 配置 wait_exponential(min=1, max=5)，
        重试间隔约 1 秒，标记为 slow 测试。
        """
        manager = MCPClientManager(
            server_configs={},
            call_timeout=5.0,
        )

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

        result = await manager.call_tool("srv__tool", {})
        assert call_count == 2  # 第一次失败，第二次成功
        assert result.success is True
        assert "recovered" in result.data

    async def test_retry_exhausted_returns_error(self) -> None:
        """持续连接错误，重试耗尽后返回错误字符串。

        tenacity stop_after_attempt(2) 最多尝试 2 次，间隔约 1 秒。
        """
        manager = MCPClientManager(
            server_configs={},
            call_timeout=5.0,
        )

        session = _make_mock_session()

        async def always_fail(name: str, args: dict[str, Any]) -> Any:
            raise ConnectionError("persistent failure")

        session.call_tool = always_fail
        manager._sessions["srv"] = session
        manager._connected = True

        result = await manager.call_tool("srv__tool", {})
        assert result.success is False
        assert "persistent failure" in result.error
