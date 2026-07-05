import pytest

from codepilot.tools_delegate import DelegateTool
from codepilot.subagent import SubagentRegistry, set_default


class FakeAgent:
    @property
    def name(self) -> str:
        return "testagent"

    @property
    def description(self) -> str:
        return "test"

    async def run(self, task: str) -> str:
        return f"done: {task}"


@pytest.mark.asyncio
async def test_delegate_tool_name_and_description():
    tool = DelegateTool("testagent", "test delegation")
    assert tool.name == "delegate_testagent"
    assert tool.description == "test delegation"
    assert tool.readonly is True


@pytest.mark.asyncio
async def test_delegate_tool_executes_subagent():
    registry = SubagentRegistry()
    registry.register(FakeAgent())
    set_default(registry)

    tool = DelegateTool("testagent", "test")
    result = await tool._execute({"task": "explore the code"}, sandbox=None, approval=None)
    assert result.success
    assert result.data == "done: explore the code"


@pytest.mark.asyncio
async def test_delegate_tool_unknown_agent():
    registry = SubagentRegistry()
    set_default(registry)

    tool = DelegateTool("nonexistent", "test")
    result = await tool._execute({"task": "hello"}, sandbox=None, approval=None)
    assert not result.success


@pytest.mark.asyncio
async def test_delegate_tool_empty_task():
    registry = SubagentRegistry()
    registry.register(FakeAgent())
    set_default(registry)

    tool = DelegateTool("testagent", "test")
    result = await tool._execute({"task": ""}, sandbox=None, approval=None)
    assert not result.success
