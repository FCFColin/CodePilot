import pytest
from codepilot.providers._impl.failover_provider import FailoverProvider, ProviderFailoverError


class MockProvider:
    def __init__(self, name: str, fail_count: int = 0):
        self.name = name
        self._fail_count = fail_count
        self._call_count = 0
        self.api_version = "v1"

    async def chat(self, messages, tools=None, system_prompt="", stream=True):
        self._call_count += 1
        if self._call_count <= self._fail_count:
            raise ConnectionError(f"{self.name} failed")
        return f"{self.name}_response"

    def format_tool_result(self, role, tool_call_id, content): return None
    def format_assistant_message(self, text, tool_calls): return None
    def native_tools(self, registry): return []
    @property
    def tool_result_role(self) -> str: return "tool"


class TestFailoverProvider:
    async def test_uses_first_when_healthy(self):
        p1, p2 = MockProvider("p1"), MockProvider("p2")
        fp = FailoverProvider([p1, p2])
        r = await fp.chat([])
        assert r == "p1_response"

    async def test_failover_to_second(self):
        p1, p2 = MockProvider("p1", 1), MockProvider("p2")
        fp = FailoverProvider([p1, p2])
        r = await fp.chat([])
        assert r == "p2_response"

    async def test_all_fail(self):
        p1, p2 = MockProvider("p1", 5), MockProvider("p2", 5)
        fp = FailoverProvider([p1, p2])
        with pytest.raises(ProviderFailoverError):
            await fp.chat([])

    async def test_marks_unhealthy(self):
        p1, p2 = MockProvider("p1", 1), MockProvider("p2")
        fp = FailoverProvider([p1, p2], health_check_interval=9999)
        await fp.chat([])
        assert fp._health[0] is False

    async def test_empty_providers_errors(self):
        with pytest.raises(ValueError):
            FailoverProvider([])