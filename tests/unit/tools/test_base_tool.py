"""BaseTool 相关单元测试。

覆盖 GetContextTool（无/有 context_manager）、
跨工具缺失必填参数测试。
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest

from codepilot.tools._impl.file_edit import EditFileTool
from codepilot.tools._impl.file_read import ReadFileTool
from codepilot.tools._impl.file_write import WriteFileTool
from codepilot.tools.registry import GetContextTool, ToolResult
from codepilot.tools._impl.search_code import SearchCodeTool
from codepilot.tools._impl.shell_exec import ShellExecTool


class TestGetContextTool:
    """GetContextTool 测试。"""

    async def test_no_context_manager(self) -> None:
        """无 context_manager 时返回不可用提示。"""
        tool = GetContextTool()
        result = await tool.execute({})
        assert isinstance(result, ToolResult)
        assert result.success
        assert "not available" in result.data

    async def test_with_context_manager(self) -> None:
        """有 context_manager 时返回统计信息。"""

        class _FakeContextManager:
            def get_stats(self) -> dict[str, Any]:
                return {
                    "total_tokens": 1000,
                    "max_tokens": 10000,
                    "message_count": 5,
                    "compressed": False,
                }

        tool = GetContextTool(context_manager=_FakeContextManager())
        result = await tool.execute({})
        assert isinstance(result, ToolResult)
        assert result.success
        assert "Total tokens: 1000" in result.data
        assert "Max tokens: 10000" in result.data
        assert "Messages: 5" in result.data
        assert "Compressed: no" in result.data


class TestMissingRequiredParam:
    """跨工具缺失必填参数测试（参数表驱动）。"""

    @pytest.mark.parametrize(
        "tool_class,execute_args,missing_param",
        [
            pytest.param(ReadFileTool, {}, "path", id="read_file"),
            pytest.param(WriteFileTool, {"content": "data"}, "path", id="write_file"),
            pytest.param(
                EditFileTool,
                {"path": "x.txt", "new_string": "b"},
                "old_string",
                id="edit_file",
            ),
            pytest.param(ShellExecTool, {}, "command", id="shell_exec"),
            pytest.param(SearchCodeTool, {}, "pattern", id="search_code"),
        ],
    )
    async def test_missing_required_param(
        self,
        tmp_path: Path,
        tool_class: type,
        execute_args: dict[str, Any],
        missing_param: str,
    ) -> None:
        """缺少必填参数时返回错误。"""
        tool = tool_class(workspace_root=str(tmp_path))
        result = await tool.execute(execute_args)
        assert isinstance(result, ToolResult)
        assert not result.success
        assert missing_param in result.error.lower()
