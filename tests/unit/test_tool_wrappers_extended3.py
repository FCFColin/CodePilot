"""tool_wrappers 补充单元测试。

覆盖：MCPToolWrapper 审批、_UICallbackWithCost 委托、TrackedToolWrapper sandbox 校验。
"""

from __future__ import annotations

from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, Mock

import pytest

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
        return ToolResult.ok("done")

    def to_openai_format(self):
        return {"type": "function", "function": {"name": "test_tool"}}

    def to_anthropic_format(self):
        return {"name": "test_tool"}


class _MockUndoTracker:
    def __init__(self):
        self.pushed = []

    def read_file(self, path):
        import os as _os
        if _os.path.isfile(path):
            with open(path, encoding="utf-8") as f:
                return f.read()
        return None

    def push(self, path, content):
        self.pushed.append((path, content))


class TestTrackedToolWrapper_Supplement:
    """TrackedToolWrapper 补充测试。"""

    async def test_sandbox_rejects_path(self, tmp_path: Path) -> None:
        tool = _MockTool()
        undo = _MockUndoTracker()
        wrapper = TrackedToolWrapper(tool, undo, workspace_root=str(tmp_path))
        sandbox = MagicMock()
        sandbox.validate_path.return_value = MagicMock(is_safe=False, reason="blocked")
        result = await wrapper._execute({"path": "evil.txt"}, sandbox=sandbox)
        assert not result.success
        assert "blocked" in str(result)

    async def test_no_path_skips_undo(self, tmp_path: Path) -> None:
        tool = _MockTool()
        undo = _MockUndoTracker()
        wrapper = TrackedToolWrapper(tool, undo, workspace_root=str(tmp_path))
        result = await wrapper._execute({}, sandbox=None)
        assert result.success
        assert len(undo.pushed) == 0

    async def test_absolute_path_resolved(self, tmp_path: Path) -> None:
        tool = _MockTool()
        f = tmp_path / "existing.txt"
        f.write_text("original")
        undo = _MockUndoTracker()
        wrapper = TrackedToolWrapper(tool, undo, workspace_root=str(tmp_path))
        result = await wrapper._execute({"path": str(f)}, sandbox=None)
        assert result.success
        assert len(undo.pushed) == 1
        assert undo.pushed[0][1] == "original"

    async def test_get_parameters_delegates(self) -> None:
        tool = _MockTool()
        undo = _MockUndoTracker()
        wrapper = TrackedToolWrapper(tool, undo, workspace_root="/tmp")
        assert wrapper.get_parameters() == tool.get_parameters()

    async def test_to_openai_format_delegates(self) -> None:
        tool = _MockTool()
        undo = _MockUndoTracker()
        wrapper = TrackedToolWrapper(tool, undo, workspace_root="/tmp")
        assert wrapper.to_openai_format() == tool.to_openai_format()

    async def test_to_anthropic_format_delegates(self) -> None:
        tool = _MockTool()
        undo = _MockUndoTracker()
        wrapper = TrackedToolWrapper(tool, undo, workspace_root="/tmp")
        assert wrapper.to_anthropic_format() == tool.to_anthropic_format()


class TestMCPToolWrapper_Supplement:
    """MCPToolWrapper 补充测试。"""

    async def test_approval_rejected(self) -> None:
        mcp_manager = AsyncMock()
        wrapper = MCPToolWrapper(
            {"name": "test_mcp", "description": "test", "input_schema": {"type": "object"}},
            mcp_manager,
        )
        approval = MagicMock()
        approval.request_approval = AsyncMock(return_value=False)
        result = await wrapper._execute({"arg": "val"}, approval=approval)
        assert not result.success
        assert "not approved" in str(result)

    async def test_approval_accepted(self) -> None:
        mcp_manager = AsyncMock()
        mcp_manager.call_tool.return_value = ToolResult.ok("success")
        wrapper = MCPToolWrapper(
            {"name": "test_mcp", "description": "test", "input_schema": {"type": "object"}},
            mcp_manager,
        )
        approval = MagicMock()
        approval.request_approval = AsyncMock(return_value=True)
        result = await wrapper._execute({"arg": "val"}, approval=approval)
        assert result.success

    async def test_str_result_backward_compat(self) -> None:
        mcp_manager = AsyncMock()
        mcp_manager.call_tool.return_value = "ok result"
        wrapper = MCPToolWrapper(
            {"name": "test_mcp", "description": "test", "input_schema": {"type": "object"}},
            mcp_manager,
        )
        result = await wrapper._execute({})
        assert result.success

    async def test_str_result_error_backward_compat(self) -> None:
        mcp_manager = AsyncMock()
        mcp_manager.call_tool.return_value = "Error: something failed"
        wrapper = MCPToolWrapper(
            {"name": "test_mcp", "description": "test", "input_schema": {"type": "object"}},
            mcp_manager,
        )
        result = await wrapper._execute({})
        assert not result.success

    def test_get_parameters(self) -> None:
        mcp_manager = Mock()
        wrapper = MCPToolWrapper(
            {"name": "test", "input_schema": {"type": "object", "properties": {"x": {"type": "string"}}}},
            mcp_manager,
        )
        params = wrapper.get_parameters()
        assert params["type"] == "object"

    def test_get_parameters_fallback(self) -> None:
        mcp_manager = Mock()
        wrapper = MCPToolWrapper(
            {"name": "test"},
            mcp_manager,
        )
        params = wrapper.get_parameters()
        assert params == {"type": "object", "properties": {}}


class TestUICallbackWithCost:
    """_UICallbackWithCost 补充测试。"""

    async def test_on_usage_records_cost(self) -> None:
        delegate = AsyncMock()
        cost_tracker = Mock()
        config = Mock()
        config.provider = "deepseek"
        config.providers = {"deepseek": Mock(model="deepseek-coder")}
        wrapper = _UICallbackWithCost(delegate, cost_tracker, config)
        await wrapper.on_usage(100, 50)
        cost_tracker.record_usage.assert_called_once_with("deepseek-coder", 100, 50)
        delegate.on_usage.assert_called_once_with(100, 50)

    async def test_delegate_attribute_passthrough(self) -> None:
        delegate = Mock()
        delegate.some_method = lambda: "result"
        wrapper = _UICallbackWithCost(delegate, Mock(), Mock())
        assert wrapper.some_method() == "result"

    async def test_missing_attribute_raises(self) -> None:
        class _PlainDelegate:
            pass
        delegate = _PlainDelegate()
        wrapper = _UICallbackWithCost(delegate, Mock(), Mock())
        with pytest.raises(AttributeError):
            _ = wrapper.nonexistent_attribute