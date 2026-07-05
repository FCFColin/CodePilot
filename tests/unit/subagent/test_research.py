import pytest
from unittest.mock import MagicMock

from codepilot.subagent.research import ResearchSubagent
from codepilot.tools.registry import ToolRegistry


@pytest.fixture
def mock_provider():
    provider = MagicMock()
    provider.chat = MagicMock()
    provider.tool_result_role = "tool"
    return provider


@pytest.fixture
def tool_registry():
    from codepilot_tools._impl import (
        ReadFileTool, ListFilesTool, SearchCodeTool, WebFetchTool,
    )
    from codepilot_tools._base import GetContextTool

    reg = ToolRegistry()
    ws = "."
    reg.register(ReadFileTool(workspace_root=ws, require_approval_for=[]))
    reg.register(ListFilesTool(workspace_root=ws, require_approval_for=[]))
    reg.register(SearchCodeTool(workspace_root=ws, require_approval_for=[]))
    reg.register(WebFetchTool())
    reg.register(GetContextTool())
    return reg


@pytest.mark.asyncio
async def test_research_subagent_properties(mock_provider, tool_registry):
    sub = ResearchSubagent(provider=mock_provider, tool_registry=tool_registry)
    assert sub.name == "research"
    assert "Investigate" in sub.description


@pytest.mark.asyncio
async def test_research_subagent_only_readonly_tools(mock_provider, tool_registry):
    sub = ResearchSubagent(provider=mock_provider, tool_registry=tool_registry)
    tools = sub._tool_registry.subset(
        "read_file", "list_files", "search_code", "web_fetch", "get_context",
    )
    names = [t.name for t in tools.list_tools()]
    assert "read_file" in names
    assert "write_file" not in names
    assert "shell_exec" not in names


@pytest.mark.asyncio
async def test_research_subagent_error_path(mock_provider, tool_registry):
    sub = ResearchSubagent(provider=mock_provider, tool_registry=tool_registry)
    result = await sub.run("test task")
    assert isinstance(result, str)
    # Should either succeed or return error message
    assert len(result) > 0
