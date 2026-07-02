"""ToolRegistry 单元测试。

覆盖工具注册/获取、列表、OpenAI/Anthropic 格式转换、
默认注册表创建、TypedDict 键约束合规性。
"""

from __future__ import annotations

from pathlib import Path

from codepilot.tools._impl.file_read import ReadFileTool
from codepilot.tools._impl.file_write import WriteFileTool
from codepilot.tools.registry import ToolRegistry


class TestToolRegistry:
    """ToolRegistry 测试：注册/获取/格式转换。"""

    def test_register_and_get(self) -> None:
        """注册工具后可按名获取。"""
        registry = ToolRegistry()
        tool = ReadFileTool(workspace_root=".")
        registry.register(tool)
        assert registry.get("read_file") is tool
        assert registry.get("nonexistent") is None

    def test_list_tools(self) -> None:
        """list_tools 返回所有已注册工具。"""
        registry = ToolRegistry()
        registry.register(ReadFileTool(workspace_root="."))
        registry.register(WriteFileTool(workspace_root="."))
        tools = registry.list_tools()
        assert len(tools) == 2

    def test_to_openai_format(self) -> None:
        """to_openai_format 返回 OpenAI 工具定义。"""
        registry = ToolRegistry()
        registry.register(ReadFileTool(workspace_root="."))
        formats = registry.to_openai_format()
        assert len(formats) == 1
        fmt = formats[0]
        assert fmt["type"] == "function"
        assert fmt["function"]["name"] == "read_file"
        assert "description" in fmt["function"]
        assert "parameters" in fmt["function"]

    def test_to_anthropic_format(self) -> None:
        """to_anthropic_format 返回 Anthropic 工具定义。"""
        registry = ToolRegistry()
        registry.register(ReadFileTool(workspace_root="."))
        formats = registry.to_anthropic_format()
        assert len(formats) == 1
        fmt = formats[0]
        assert fmt["name"] == "read_file"
        assert "description" in fmt
        assert "input_schema" in fmt

    def test_create_default_registry(self, tmp_path: Path) -> None:
        """create_default_registry 创建包含 10 个工具的注册表。"""
        registry = ToolRegistry.create_default_registry(workspace_root=str(tmp_path))
        tools = registry.list_tools()
        assert len(tools) == 10
        names = {t.name for t in tools}
        expected = {
            "read_file",
            "write_file",
            "edit_file",
            "list_files",
            "shell_exec",
            "search_code",
            "web_fetch",
            "get_context",
            "diagnose",
            "plan",
        }
        assert names == expected

    def test_tool_format_typeddict_compliance(self) -> None:
        """工具格式输出符合 TypedDict 键约束。"""
        tool = ReadFileTool(workspace_root=".")
        openai_fmt = tool.to_openai_format()
        # OpenAIToolDef 必须含 type 和 function
        assert set(openai_fmt.keys()) == {"type", "function"}
        # function 子结构必须含 name/description/parameters
        assert set(openai_fmt["function"].keys()) == {
            "name",
            "description",
            "parameters",
        }
        anthropic_fmt = tool.to_anthropic_format()
        # AnthropicToolDef 必须含 name/description/input_schema
        assert set(anthropic_fmt.keys()) == {"name", "description", "input_schema"}
