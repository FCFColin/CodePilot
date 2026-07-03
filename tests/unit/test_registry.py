from __future__ import annotations

from unittest.mock import MagicMock

import pytest

from codepilot_foundation.exceptions import ToolError
from codepilot.tools._base import _idempotency_cache
from codepilot.tools.registry import (
    BaseTool,
    GetContextTool,
    ToolRegistry,
    ToolResult,
)


class TestToolResult:
    def test_ok_creates_success(self) -> None:
        r = ToolResult.ok("data")
        assert r.success is True
        assert r.data == "data"
        assert r.error is None

    def test_ok_with_metadata(self) -> None:
        r = ToolResult.ok("data", path="/x", status=200)
        assert r.metadata == {"path": "/x", "status": 200}

    def test_fail_creates_failure(self) -> None:
        r = ToolResult.fail("error msg")
        assert r.success is False
        assert r.error == "error msg"
        assert r.data == ""

    def test_str_success_returns_data(self) -> None:
        r = ToolResult.ok("output")
        assert str(r) == "output"

    def test_str_failure_returns_error_prefix(self) -> None:
        r = ToolResult.fail("something went wrong")
        assert str(r) == "Error: something went wrong"


class _ConcreteTool(BaseTool):
    name = "test_tool"
    description = "A test tool"
    idempotent = True

    async def _execute(self, arguments, sandbox=None, approval=None):
        return ToolResult.ok(f"executed: {arguments}")


class TestBaseTool:
    async def test_execute_delegates_to_subclass(self) -> None:
        tool = _ConcreteTool()
        result = await tool.execute({"key": "value"})
        assert result.success
        assert "value" in result.data

    def test_get_parameters_no_model_returns_empty(self) -> None:
        tool = _ConcreteTool()
        params = tool.get_parameters()
        assert params["type"] == "object"
        assert params["properties"] == {}

    def test_to_openai_format(self) -> None:
        tool = _ConcreteTool()
        result = tool.to_openai_format()
        assert result["type"] == "function"
        assert result["function"]["name"] == "test_tool"

    def test_to_anthropic_format(self) -> None:
        tool = _ConcreteTool()
        result = tool.to_anthropic_format()
        assert result["name"] == "test_tool"


class TestIdempotency:
    async def test_idempotency_key_caches_result(self) -> None:
        _idempotency_cache.clear()
        tool = _ConcreteTool()
        r1 = await tool.execute({"key": "v", "idempotency_key": "k1"})
        r2 = await tool.execute({"key": "v2", "idempotency_key": "k1"})
        assert r1.data == r2.data  # cached

    async def test_different_keys_not_cached(self) -> None:
        _idempotency_cache.clear()
        tool = _ConcreteTool()
        r1 = await tool.execute({"key": "v1", "idempotency_key": "k1"})
        r2 = await tool.execute({"key": "v2", "idempotency_key": "k2"})
        assert r1.data != r2.data

    async def test_idempotency_key_popped_from_arguments(self) -> None:
        _idempotency_cache.clear()
        tool = _ConcreteTool()
        args = {"key": "v", "idempotency_key": "k1"}
        await tool.execute(args)
        assert "idempotency_key" not in args


class TestGetContextTool:
    async def test_without_context_manager(self) -> None:
        tool = GetContextTool()
        result = await tool.execute({})
        assert result.data == "Context manager not available"

    async def test_with_context_manager(self) -> None:
        mock_cm = MagicMock()
        mock_cm.get_stats.return_value = {
            "total_tokens": 500,
            "max_tokens": 2000,
            "message_count": 10,
            "compression_count": 0,
        }
        tool = GetContextTool(context_manager=mock_cm)
        result = await tool.execute({})
        assert result.success
        assert "500" in result.data
        assert "2000" in result.data

    async def test_context_manager_exception(self) -> None:
        mock_cm = MagicMock()
        mock_cm.get_stats.side_effect = ValueError("broken")
        tool = GetContextTool(context_manager=mock_cm)
        with pytest.raises(ToolError):
            await tool.execute({})

    async def test_compressed_flag_shown(self) -> None:
        mock_cm = MagicMock()
        mock_cm.get_stats.return_value = {
            "total_tokens": 100,
            "max_tokens": 2000,
            "message_count": 5,
            "compression_count": 1,
        }
        tool = GetContextTool(context_manager=mock_cm)
        result = await tool.execute({})
        assert "yes" in result.data

    def test_get_parameters_returns_empty_schema(self) -> None:
        tool = GetContextTool()
        assert tool.get_parameters()["type"] == "object"


class TestToolRegistry:
    def test_register_and_get(self) -> None:
        reg = ToolRegistry()
        tool = _ConcreteTool()
        reg.register(tool)
        assert reg.get("test_tool") is tool

    def test_get_nonexistent_returns_none(self) -> None:
        reg = ToolRegistry()
        assert reg.get("nonexistent") is None

    def test_list_tools(self) -> None:
        reg = ToolRegistry()
        t1 = _ConcreteTool()
        t2 = _ConcreteTool()
        t2.name = "tool2"
        reg.register(t1)
        reg.register(t2)
        tools = reg.list_tools()
        assert len(tools) == 2

    def test_register_overwrites(self) -> None:
        reg = ToolRegistry()
        t1 = _ConcreteTool()
        t2 = _ConcreteTool()
        reg.register(t1)
        reg.register(t2)
        assert reg.get("test_tool") is t2  # last wins

    def test_to_openai_format(self) -> None:
        reg = ToolRegistry()
        reg.register(_ConcreteTool())
        result = reg.to_openai_format()
        assert len(result) == 1
        assert result[0]["function"]["name"] == "test_tool"

    def test_to_anthropic_format(self) -> None:
        reg = ToolRegistry()
        reg.register(_ConcreteTool())
        result = reg.to_anthropic_format()
        assert len(result) == 1
        assert result[0]["name"] == "test_tool"

    def test_create_default_registry(self) -> None:
        reg = ToolRegistry.create_default_registry()
        tools = reg.list_tools()
        names = [t.name for t in tools]
        assert "read_file" in names
        assert "edit_file" in names
        assert "write_file" in names
        assert "shell_exec" in names
        assert "web_fetch" in names
        assert "search_code" in names
        assert "list_files" in names
        assert "diagnose" in names
        assert "plan" in names
        assert "get_context" in names
        assert len(names) == 10

    def test_create_default_registry_custom_workspace(self) -> None:
        reg = ToolRegistry.create_default_registry(workspace_root="/custom")
        read_tool = reg.get("read_file")
        assert read_tool is not None
