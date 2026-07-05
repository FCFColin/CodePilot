from codepilot.session.renderer import Renderer


class FakeRenderer:
    @property
    def format_name(self) -> str:
        return "fake"

    def render(self, record: dict) -> str:
        return f"rendered: {record.get('id', 'unknown')}"


def test_renderer_protocol():
    renderer = FakeRenderer()
    assert isinstance(renderer, Renderer)
    assert renderer.format_name == "fake"
    result = renderer.render({"id": "test-123"})
    assert result == "rendered: test-123"
