from __future__ import annotations

from pathlib import Path
from unittest.mock import AsyncMock, MagicMock

from codepilot.tool_wrappers import (
    MCPToolWrapper,
    TrackedToolWrapper,
    _UICallbackWithCost,
)
from codepilot.tools.registry import ToolResult


class _MockTool:
    name = "test_tool"
    description = "A mock tool"
    idempotent = True

    def get_parameters(self):
        return {"type": "object", "properties": {}}

    async def execute(self, arguments, sandbox=None, approval=None):
        path = arguments.get("path", "")
        if path == "fail":
            return ToolResult.fail("execution failed")
        return ToolResult.ok(f"written: {path}")

    def to_openai_format(self):
        return {"type": "function", "function": {"name": "test_tool"}}

    def to_anthropic_format(self):
        return {"name": "test_tool"}


class _MockUndoTracker:
    def __init__(self):
        self.pushed = []

    def read_file(self, path):
        if "existing" in path:
            return "old content"
        return None

    def push(self, path, content):
        self.pushed.append((path, content))


class TestTrackedToolWrapper:
    async def test_execute_records_undo(self, tmp_path: Path) -> None:
        tool = _MockTool()
        undo = _MockUndoTracker()
        wrapper = TrackedToolWrapper(
            tool, undo, workspace_root=str(tmp_path)
        )
        result = await wrapper._execute({"path": "test.txt"}, sandbox=None)
        assert result.success
        assert len(undo.pushed) == 1
        assert undo.pushed[0][0].endswith("test.txt")

    async def test_execute_fail_does_not_push_undo(self, tmp_path: Path) -> None:
        tool = _MockTool()
        undo = _MockUndoTracker()
        wrapper = TrackedToolWrapper(
            tool, undo, workspace_root=str(tmp_path)
        )
        await wrapper._execute({"path": "fail"}, sandbox=None)
        assert len(undo.pushed) == 1

    async def test_sandbox_rejects_path(self, tmp_path: Path) -> None:
        tool = _MockTool()
        undo = _MockUndoTracker()
        wrapper = TrackedToolWrapper(
            tool, undo, workspace_root=str(tmp_path)
        )
        mock_sandbox = MagicMock()
        mock_sandbox.validate_path.return_value = MagicMock(
            is_safe=False, reason="blocked"
        )
        result = await wrapper._execute(
            {"path": "test.txt"}, sandbox=mock_sandbox
        )
        assert not result.success
        assert len(undo.pushed) == 0

    def test_get_parameters_delegates(self) -> None:
        tool = _MockTool()
        wrapper = TrackedToolWrapper(tool, _MockUndoTracker(), "/fake")
        assert wrapper.get_parameters() == tool.get_parameters()

    def test_to_openai_format_delegates(self) -> None:
        tool = _MockTool()
        wrapper = TrackedToolWrapper(tool, _MockUndoTracker(), "/fake")
        assert wrapper.to_openai_format() == tool.to_openai_format()

    def test_to_anthropic_format_delegates(self) -> None:
        tool = _MockTool()
        wrapper = TrackedToolWrapper(tool, _MockUndoTracker(), "/fake")
        assert wrapper.to_anthropic_format() == tool.to_anthropic_format()

    def test_name_and_description_match_tool(self) -> None:
        tool = _MockTool()
        wrapper = TrackedToolWrapper(tool, _MockUndoTracker(), "/fake")
        assert wrapper.name == "test_tool"
        assert wrapper.description == "A mock tool"

    async def test_abs_path_handling(self, tmp_path: Path) -> None:
        tool = _MockTool()
        undo = _MockUndoTracker()
        wrapper = TrackedToolWrapper(
            tool, undo, workspace_root=str(tmp_path)
        )
        result = await wrapper._execute({"path": str(tmp_path / "abs.txt")}, sandbox=None)
        assert result.success
        assert len(undo.pushed) == 1


class TestMCPToolWrapper:
    def test_name_and_description_from_mcp_tool(self) -> None:
        mcp_tool = {"name": "mcp_echo", "description": "Echo tool"}
        wrapper = MCPToolWrapper(mcp_tool, MagicMock())
        assert wrapper.name == "mcp_echo"
        assert wrapper.description == "Echo tool"

    def test_get_parameters_from_input_schema(self) -> None:
        mcp_tool = {
            "name": "mcp_echo",
            "input_schema": {
                "type": "object",
                "properties": {"msg": {"type": "string"}},
            },
        }
        wrapper = MCPToolWrapper(mcp_tool, MagicMock())
        params = wrapper.get_parameters()
        assert params["properties"]["msg"]["type"] == "string"

    def test_get_parameters_fallback_when_no_schema(self) -> None:
        mcp_tool = {"name": "mcp_test"}
        wrapper = MCPToolWrapper(mcp_tool, MagicMock())
        params = wrapper.get_parameters()
        assert params == {"type": "object", "properties": {}}

    async def test_execute_calls_mcp_manager(self) -> None:
        mock_manager = AsyncMock()
        mock_manager.call_tool.return_value = ToolResult.ok("mcp response")
        mcp_tool = {"name": "mcp_echo"}
        wrapper = MCPToolWrapper(mcp_tool, mock_manager)
        result = await wrapper._execute({"msg": "hello"})
        assert result.success
        assert result.data == "mcp response"

    async def test_execute_with_approval_denied(self) -> None:
        mock_manager = AsyncMock()
        mock_approval = AsyncMock()
        mock_approval.request_approval.return_value = False
        mcp_tool = {"name": "mcp_echo"}
        wrapper = MCPToolWrapper(mcp_tool, mock_manager)
        result = await wrapper._execute(
            {"msg": "hello"}, approval=mock_approval
        )
        assert not result.success

    async def test_execute_with_approval_granted(self) -> None:
        mock_manager = AsyncMock()
        mock_manager.call_tool.return_value = ToolResult.ok("result")
        mock_approval = AsyncMock()
        mock_approval.request_approval.return_value = True
        mcp_tool = {"name": "mcp_echo"}
        wrapper = MCPToolWrapper(mcp_tool, mock_manager)
        result = await wrapper._execute(
            {"msg": "hello"}, approval=mock_approval
        )
        assert result.success

    async def test_backward_compat_str_result_ok(self) -> None:
        mock_manager = AsyncMock()
        mock_manager.call_tool.return_value = "success output"
        mcp_tool = {"name": "mcp_echo"}
        wrapper = MCPToolWrapper(mcp_tool, mock_manager)
        result = await wrapper._execute({})
        assert result.success
        assert result.data == "success output"

    async def test_backward_compat_str_result_error(self) -> None:
        mock_manager = AsyncMock()
        mock_manager.call_tool.return_value = "Error: something failed"
        mcp_tool = {"name": "mcp_echo"}
        wrapper = MCPToolWrapper(mcp_tool, mock_manager)
        result = await wrapper._execute({})
        assert not result.success


class TestUICallbackWithCost:
    async def test_on_usage_records_cost(self) -> None:
        mock_delegate = AsyncMock()
        mock_config = MagicMock()
        mock_config.provider = "test"
        mock_cost = MagicMock()

        cb = _UICallbackWithCost(mock_delegate, mock_cost, mock_config)
        await cb.on_usage(100, 50)

        mock_cost.record_usage.assert_called_once()
        mock_delegate.on_usage.assert_called_once_with(100, 50)

    def test_getattr_delegates(self) -> None:
        class Delegate:
            def custom_method(self) -> str:
                return "custom"

        delegate = Delegate()
        mock_config = MagicMock()
        mock_cost = MagicMock()

        cb = _UICallbackWithCost(delegate, mock_cost, mock_config)
        assert cb.custom_method() == "custom"

    def test_getattr_missing_raises(self) -> None:
        mock_delegate = object()
        mock_config = MagicMock()
        mock_cost = MagicMock()

        cb = _UICallbackWithCost(mock_delegate, mock_cost, mock_config)
        try:
            cb.nonexistent
            assert False, "Should have raised"
        except AttributeError:
            pass
