from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock, patch

from codepilot.tool_wrappers import (
    MCPToolWrapper,
    TrackedToolWrapper,
    _UICallbackWithCost,
)
from codepilot.tools.registry import BaseTool, ToolResult
from codepilot_foundation.undo import UndoTracker


class _StubTool(BaseTool):
    name = "write_file"
    description = "Write a file"
    idempotent = False

    def get_parameters(self):
        return {"type": "object", "properties": {"path": {"type": "string"}}}

    async def _execute(self, arguments, sandbox=None, approval=None):
        return ToolResult.ok("done")


class _FailTool(BaseTool):
    name = "write_file"
    description = "Write a file"
    idempotent = False

    def get_parameters(self):
        return {"type": "object"}

    async def _execute(self, arguments, sandbox=None, approval=None):
        return ToolResult.fail("write failed")


class TestTrackedToolWrapperFormats:
    def test_get_parameters(self):
        w = TrackedToolWrapper(_StubTool(), UndoTracker(), "/tmp")
        assert w.get_parameters()["type"] == "object"

    def test_to_openai_format(self):
        w = TrackedToolWrapper(_StubTool(), UndoTracker(), "/tmp")
        assert w.to_openai_format() is not None

    def test_to_anthropic_format(self):
        w = TrackedToolWrapper(_StubTool(), UndoTracker(), "/tmp")
        assert w.to_anthropic_format() is not None


class TestSandboxValidation:
    async def test_path_validation_failure(self):
        w = TrackedToolWrapper(_StubTool(), UndoTracker(), "/tmp")
        sb = MagicMock()
        vr = MagicMock(is_safe=False, reason="outside workspace")
        sb.validate_path = MagicMock(return_value=vr)
        r = await w.execute({"path": "/etc/passwd"}, sandbox=sb)
        assert r.success is False
        assert "path validation failed" in r.error

    async def test_oserror_path_resolution(self):
        w = TrackedToolWrapper(_StubTool(), UndoTracker(), "/tmp")
        with patch("os.path.isabs", side_effect=OSError("bad")):
            r = await w.execute({"path": "some/path"})
        assert r.success is True


class TestMCPApproval:
    async def test_approval_denied(self):
        t = {"name": "srv__t", "description": "d", "input_schema": {"type": "object"}}
        mgr = MagicMock()
        w = MCPToolWrapper(t, mgr)
        ap = MagicMock()
        ap.request_approval = AsyncMock(return_value=False)
        r = await w.execute({}, approval=ap)
        assert r.success is False
        assert "not approved" in r.error

    async def test_approval_granted(self):
        t = {"name": "srv__t", "description": "d", "input_schema": {"type": "object"}}
        mgr = MagicMock()
        mgr.call_tool = AsyncMock(return_value=ToolResult.ok("ok"))
        w = MCPToolWrapper(t, mgr)
        ap = MagicMock()
        ap.request_approval = AsyncMock(return_value=True)
        r = await w.execute({}, approval=ap)
        assert r.success is True

    async def test_str_error_compat(self):
        t = {"name": "srv__t", "description": "d", "input_schema": {"type": "object"}}
        mgr = MagicMock()
        mgr.call_tool = AsyncMock(return_value="Error: fail")
        w = MCPToolWrapper(t, mgr)
        r = await w.execute({})
        assert r.success is False

    async def test_str_ok_compat(self):
        t = {"name": "srv__t", "description": "d", "input_schema": {"type": "object"}}
        mgr = MagicMock()
        mgr.call_tool = AsyncMock(return_value="success")
        w = MCPToolWrapper(t, mgr)
        r = await w.execute({})
        assert r.success is True
        assert r.data == "success"

    def test_get_params_with_schema(self):
        t = {
            "name": "t",
            "description": "d",
            "input_schema": {"type": "object", "properties": {"a": {"type": "string"}}},
        }
        w = MCPToolWrapper(t, MagicMock())
        p = w.get_parameters()
        assert p["type"] == "object"
        assert "a" in p["properties"]

    def test_get_params_default(self):
        t = {"name": "t", "description": "d"}
        w = MCPToolWrapper(t, MagicMock())
        p = w.get_parameters()
        assert p["type"] == "object"
        assert p["properties"] == {}


class TestUICallbackWithCost:
    async def test_on_usage_records_cost(self):
        d = MagicMock()
        d.on_text_delta = AsyncMock()
        d.on_thinking_delta = AsyncMock()
        d.on_tool_call = AsyncMock()
        d.on_tool_result = AsyncMock()
        d.on_usage = AsyncMock()
        d.on_error = AsyncMock()
        d.on_turn_end = AsyncMock()
        tr = MagicMock()
        cfg = MagicMock()
        cfg.providers = {"openai": MagicMock(model="gpt-4")}
        cfg.provider = "openai"
        w = _UICallbackWithCost(d, tr, cfg)
        await w.on_usage(100, 50)
        tr.record_usage.assert_called_once_with("gpt-4", 100, 50)
        d.on_usage.assert_called_once_with(100, 50)

    async def test_all_delegated(self):
        d = MagicMock()
        d.on_text_delta = AsyncMock()
        d.on_thinking_delta = AsyncMock()
        d.on_tool_call = AsyncMock()
        d.on_tool_result = AsyncMock()
        d.on_usage = AsyncMock()
        d.on_error = AsyncMock()
        d.on_turn_end = AsyncMock()
        tr = MagicMock()
        cfg = MagicMock()
        cfg.providers = {"openai": MagicMock(model="gpt-4")}
        cfg.provider = "openai"
        w = _UICallbackWithCost(d, tr, cfg)
        await w.on_text_delta("hi")
        await w.on_thinking_delta("th")
        await w.on_tool_call("t", {})
        await w.on_tool_result("t", "r", True)
        await w.on_error("e")
        await w.on_turn_end()
        d.on_text_delta.assert_called_once_with("hi")
        d.on_thinking_delta.assert_called_once_with("th")
        d.on_tool_call.assert_called_once_with("t", {})
        d.on_tool_result.assert_called_once_with("t", "r", True)
        d.on_error.assert_called_once_with("e")
        d.on_turn_end.assert_called_once()
