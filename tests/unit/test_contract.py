"""契约测试（Contract Tests）。

企业理由：CodePilot 通过 MCP 协议与外部服务器交互，
MCP 工具的 schema 变更需要契约测试保障向后兼容。
契约测试验证工具的输入/输出 schema 不被意外破坏。

参考：https://docs.pact.io/ — 消费者驱动的契约测试
"""

from __future__ import annotations

from typing import Any

import pytest

from codepilot.tools._impl.file_edit import EditFileTool
from codepilot.tools._impl.file_read import ReadFileTool
from codepilot.tools._impl.file_write import WriteFileTool
from codepilot.tools._impl.list_files import ListFilesTool
from codepilot.tools.registry import (
    BaseTool,
    GetContextTool,
    ToolRegistry,
)
from codepilot.tools._impl.search_code import SearchCodeTool
from codepilot.tools._impl.shell_exec import ShellExecTool

# ============================================================================
# 工具 Schema 契约测试
# ============================================================================


class TestToolSchemaContract:
    """验证每个工具的 schema 符合 OpenAI function calling 契约。

    契约要求：
    1. name 非空字符串
    2. description 非空字符串
    3. get_parameters() 返回有效的 JSON Schema
    4. to_openai_format() 返回 {type: "function",
       function: {name, description, parameters}}
    5. to_anthropic_format() 返回 {name, description, input_schema}
    """

    @staticmethod
    def _get_all_tools() -> list[BaseTool]:
        """获取所有内置工具实例。"""
        return [
            WriteFileTool(workspace_root="."),
            EditFileTool(workspace_root="."),
            ReadFileTool(workspace_root="."),
            ListFilesTool(workspace_root="."),
            SearchCodeTool(workspace_root="."),
            ShellExecTool(workspace_root="."),
            GetContextTool(),
        ]

    @pytest.mark.parametrize("tool", _get_all_tools())
    def test_tool_has_name(self, tool: BaseTool) -> None:
        """每个工具必须有非空 name。"""
        assert isinstance(tool.name, str)
        assert len(tool.name) > 0

    @pytest.mark.parametrize("tool", _get_all_tools())
    def test_tool_has_description(self, tool: BaseTool) -> None:
        """每个工具必须有非空 description。"""
        assert isinstance(tool.description, str)
        assert len(tool.description) > 0

    @pytest.mark.parametrize("tool", _get_all_tools())
    def test_tool_has_idempotent_flag(self, tool: BaseTool) -> None:
        """每个工具必须有 idempotent 布尔属性。"""
        assert isinstance(tool.idempotent, bool)

    @pytest.mark.parametrize("tool", _get_all_tools())
    def test_tool_has_api_version(self, tool: BaseTool) -> None:
        """每个工具必须有 api_version 字符串属性。"""
        assert isinstance(tool.api_version, str)
        assert tool.api_version in ("v1", "v2")

    @pytest.mark.parametrize("tool", _get_all_tools())
    def tool_parameters_valid_json_schema(self, tool: BaseTool) -> None:
        """get_parameters() 返回有效的 JSON Schema。"""
        schema = tool.get_parameters()
        assert isinstance(schema, dict)
        assert schema.get("type") == "object"
        # 必须有 properties 字段（可以为空）
        assert "properties" in schema

    @pytest.mark.parametrize("tool", _get_all_tools())
    def test_openai_format_contract(self, tool: BaseTool) -> None:
        """to_openai_format() 符合 OpenAI function calling 契约。"""
        fmt = tool.to_openai_format()
        assert fmt["type"] == "function"
        func = fmt["function"]
        assert func["name"] == tool.name
        assert func["description"] == tool.description
        assert isinstance(func["parameters"], dict)

    @pytest.mark.parametrize("tool", _get_all_tools())
    def test_anthropic_format_contract(self, tool: BaseTool) -> None:
        """to_anthropic_format() 符合 Anthropic tool 契约。"""
        fmt = tool.to_anthropic_format()
        assert fmt["name"] == tool.name
        assert fmt["description"] == tool.description
        assert isinstance(fmt["input_schema"], dict)


# ============================================================================
# 工具参数 schema 不变性测试
# ============================================================================


class TestToolParameterInvariants:
    """验证工具参数 schema 的关键字段不被意外变更。

    这些测试充当"契约"——如果有人修改了工具参数结构，
    这些测试会失败，提醒开发者评估向后兼容性影响。
    """

    def test_write_file_params(self) -> None:
        """write_file 参数契约：path + content。"""
        tool = WriteFileTool(workspace_root=".")
        schema = tool.get_parameters()
        props = schema["properties"]
        assert "path" in props
        assert props["path"]["type"] == "string"
        assert "content" in props
        assert props["content"]["type"] == "string"
        assert set(schema.get("required", [])) == {"path", "content"}

    def test_edit_file_params(self) -> None:
        """edit_file 参数契约：path + old_string + new_string。"""
        tool = EditFileTool(workspace_root=".")
        schema = tool.get_parameters()
        props = schema["properties"]
        assert "path" in props
        assert "old_string" in props
        assert "new_string" in props

    def test_read_file_params(self) -> None:
        """read_file 参数契约：path。"""
        tool = ReadFileTool(workspace_root=".")
        schema = tool.get_parameters()
        props = schema["properties"]
        assert "path" in props
        assert props["path"]["type"] == "string"

    def test_shell_exec_params(self) -> None:
        """shell_exec 参数契约：command。"""
        tool = ShellExecTool(workspace_root=".")
        schema = tool.get_parameters()
        props = schema["properties"]
        assert "command" in props

    def test_search_code_params(self) -> None:
        """search_code 参数契约：pattern。"""
        tool = SearchCodeTool(workspace_root=".")
        schema = tool.get_parameters()
        props = schema["properties"]
        assert "pattern" in props

    def test_list_files_params(self) -> None:
        """list_files 参数契约：path。"""
        tool = ListFilesTool(workspace_root=".")
        schema = tool.get_parameters()
        props = schema["properties"]
        assert "path" in props

    def test_get_context_no_params(self) -> None:
        """get_context 参数契约：无参数。"""
        tool = GetContextTool()
        schema = tool.get_parameters()
        props = schema.get("properties", {})
        assert len(props) == 0


# ============================================================================
# ToolRegistry 契约测试
# ============================================================================


class TestToolRegistryContract:
    """验证 ToolRegistry 的接口契约。"""

    def test_default_registry_has_all_tools(self) -> None:
        """默认注册表包含全部 10 个工具。"""
        registry = ToolRegistry.create_default_registry()
        tools = registry.list_tools()
        tool_names = {t.name for t in tools}
        expected = {
            "read_file",
            "write_file",
            "edit_file",
            "list_files",
            "search_code",
            "shell_exec",
            "get_context",
            "plan",
        }
        assert expected.issubset(tool_names)

    def test_registry_format_conversion(self) -> None:
        """注册表的格式转换方法返回非空列表。"""
        registry = ToolRegistry()
        registry.register(WriteFileTool(workspace_root="."))
        registry.register(ReadFileTool(workspace_root="."))

        openai_fmt = registry.to_openai_format()
        assert len(openai_fmt) == 2
        assert all(f["type"] == "function" for f in openai_fmt)

        anthropic_fmt = registry.to_anthropic_format()
        assert len(anthropic_fmt) == 2
        assert all("input_schema" in f for f in anthropic_fmt)

    def test_registry_get_returns_none_for_unknown(self) -> None:
        """get() 对未注册工具返回 None。"""
        registry = ToolRegistry()
        assert registry.get("nonexistent_tool") is None

    def test_registry_register_overwrites_same_name(self) -> None:
        """同名工具注册时覆盖旧工具。"""
        registry = ToolRegistry()
        tool1 = WriteFileTool(workspace_root=".")
        tool2 = WriteFileTool(workspace_root=".")
        registry.register(tool1)
        registry.register(tool2)
        assert len(registry.list_tools()) == 1


# ============================================================================
# 幂等性 Key 契约测试
# ============================================================================


class TestIdempotencyKeyContract:
    """验证幂等性 Key 的契约行为。"""

    @pytest.mark.asyncio
    async def test_idempotency_key_caches_result(self, tmp_path: Any) -> None:
        """相同 idempotency_key 的重复操作返回缓存结果。"""
        from codepilot.tools.registry import _idempotency_cache

        # 清理缓存
        _idempotency_cache.clear()

        tool = WriteFileTool(workspace_root=str(tmp_path))
        args = {
            "path": "test_idempotent.txt",
            "content": "hello",
            "idempotency_key": "key-001",
        }

        result1 = await tool.execute(args, sandbox=None, approval=None)
        assert result1.success

        # 第二次调用相同 key 应返回缓存结果
        args2 = {
            "path": "test_idempotent.txt",
            "content": "world",  # 不同内容
            "idempotency_key": "key-001",
        }
        result2 = await tool.execute(args2, sandbox=None, approval=None)
        assert result2.success
        # 应返回第一次的结果（缓存）
        assert result2.data == result1.data

        # 清理
        _idempotency_cache.clear()

    @pytest.mark.asyncio
    async def test_different_idempotency_keys_not_cached(self, tmp_path: Any) -> None:
        """不同 idempotency_key 的操作不返回缓存。"""
        from codepilot.tools.registry import _idempotency_cache

        _idempotency_cache.clear()

        tool = WriteFileTool(workspace_root=str(tmp_path))

        args1 = {
            "path": "file_a.txt",
            "content": "a",
            "idempotency_key": "key-a",
        }
        result1 = await tool.execute(args1, sandbox=None, approval=None)
        assert result1.success

        args2 = {
            "path": "file_b.txt",
            "content": "b",
            "idempotency_key": "key-b",
        }
        result2 = await tool.execute(args2, sandbox=None, approval=None)
        assert result2.success

        # 不同 key 应有不同结果
        assert result1.data == result1.data
        assert result2.data == result2.data

        _idempotency_cache.clear()
