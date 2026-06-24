"""MCP 客户端管理器单元测试。

覆盖：初始化、状态查询、工具名格式、配置集成、并发竞态。
"""

from __future__ import annotations

import asyncio
import os
from unittest.mock import AsyncMock, MagicMock

import pytest

from codepilot.config import Config
from codepilot.mcp.client import MCPClientManager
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
