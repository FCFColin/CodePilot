from codepilot_tools.registry import ToolRegistry
from codepilot_tools._base import BaseTool
from codepilot_foundation.protocols._tool import ToolResult


class FakeReadTool(BaseTool):
    name = "read_file"
    description = "Read a file"
    readonly = True

    async def _execute(self, arguments, sandbox=None, approval=None):
        return ToolResult.ok("content")


class FakeWriteTool(BaseTool):
    name = "write_file"
    description = "Write a file"
    readonly = False

    async def _execute(self, arguments, sandbox=None, approval=None):
        return ToolResult.ok("done")


def test_subset_includes_requested_tools():
    registry = ToolRegistry()
    registry.register(FakeReadTool())
    registry.register(FakeWriteTool())
    subset = registry.subset("read_file")
    assert subset.get("read_file") is not None
    assert subset.get("write_file") is None


def test_subset_unknown_name_returns_empty():
    registry = ToolRegistry()
    registry.register(FakeReadTool())
    subset = registry.subset("nonexistent")
    assert subset.list_tools() == []


def test_subset_preserves_tool_identity():
    registry = ToolRegistry()
    tool = FakeReadTool()
    registry.register(tool)
    subset = registry.subset("read_file")
    assert subset.get("read_file") is tool


def test_subset_is_independent():
    registry = ToolRegistry()
    registry.register(FakeReadTool())
    subset = registry.subset("read_file")
    # adding to original doesn't affect subset
    registry.register(FakeWriteTool())
    assert subset.get("write_file") is None
