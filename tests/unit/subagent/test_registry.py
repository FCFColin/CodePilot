import pytest

from codepilot.subagent import Subagent, SubagentRegistry


class FakeSubagent:
    @property
    def name(self) -> str:
        return "fake"

    @property
    def description(self) -> str:
        return "A fake subagent for testing"

    async def run(self, task: str) -> str:
        return f"result: {task}"


@pytest.mark.asyncio
async def test_register_and_run():
    registry = SubagentRegistry()
    agent = FakeSubagent()
    registry.register(agent)
    assert registry.get("fake") is agent
    result = await agent.run("hello")
    assert result == "result: hello"


def test_list_names():
    registry = SubagentRegistry()
    registry.register(FakeSubagent())
    assert registry.names() == ["fake"]


def test_get_nonexistent():
    registry = SubagentRegistry()
    assert registry.get("nonexistent") is None


def test_default_global():
    from codepilot.subagent.registry import get_default, set_default

    r1 = get_default()
    assert r1 is not None
    r2 = get_default()
    assert r1 is r2

    r3 = SubagentRegistry()
    set_default(r3)
    assert get_default() is r3
