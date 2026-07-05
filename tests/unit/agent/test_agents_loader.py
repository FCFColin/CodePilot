import tempfile
from pathlib import Path

from codepilot.agent.agents_loader import load_markdown_agents


def test_load_markdown_agents_dir_not_exists():
    agents = load_markdown_agents("/nonexistent/path")
    assert agents == []


def test_load_markdown_agents_valid_file():
    with tempfile.TemporaryDirectory() as tmpdir:
        d = Path(tmpdir)
        agent_file = d / "my_agent.md"
        agent_file.write_text(
            "---\n"
            "name: my_agent\n"
            "description: My custom agent\n"
            "max_tool_calls: 10\n"
            "---\n"
            "You are a helpful agent.\n"
            "Be concise.\n",
            encoding="utf-8",
        )
        agents = load_markdown_agents(str(d))
        assert len(agents) == 1
        assert agents[0]["name"] == "my_agent"
        assert agents[0]["description"] == "My custom agent"
        assert agents[0]["max_tool_calls"] == 10
        assert "helpful" in agents[0]["system_prompt"]


def test_load_markdown_agents_skips_invalid():
    with tempfile.TemporaryDirectory() as tmpdir:
        d = Path(tmpdir)
        # No frontmatter
        (d / "bad.md").write_text("Just content", encoding="utf-8")
        agents = load_markdown_agents(str(d))
        assert agents == []


def test_load_markdown_agents_sorts_files():
    with tempfile.TemporaryDirectory() as tmpdir:
        d = Path(tmpdir)
        (d / "b_agent.md").write_text(
            "---\nname: b\n---\ntext b", encoding="utf-8"
        )
        (d / "a_agent.md").write_text(
            "---\nname: a\n---\ntext a", encoding="utf-8"
        )
        agents = load_markdown_agents(str(d))
        assert [a["name"] for a in agents] == ["a", "b"]
