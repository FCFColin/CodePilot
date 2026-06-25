"""工具系统单元测试。

覆盖 7 个核心工具的正常/边界/错误路径，以及注册表的格式转换。
使用 tmp_path fixture 隔离文件系统，不写死路径。
"""

from __future__ import annotations

import sys
from pathlib import Path
from typing import Any

import pytest

from codepilot.security.sandbox import ValidationResult
from codepilot.tools.file_edit import EditFileTool
from codepilot.tools.file_read import ReadFileTool
from codepilot.tools.file_write import WriteFileTool
from codepilot.tools.list_files import ListFilesTool
from codepilot.tools.registry import GetContextTool, ToolRegistry, ToolResult
from codepilot.tools.search_code import SearchCodeTool
from codepilot.tools.shell_exec import ShellExecTool

# ============================================================================
# 辅助类：mock sandbox 与 approval
# ============================================================================


class _MockSandbox:
    """模拟沙箱，按路径/命令黑名单拒绝。"""

    def __init__(
        self,
        reject_path_patterns: list[str] | None = None,
        reject_command_patterns: list[str] | None = None,
    ) -> None:
        self.reject_path_patterns = reject_path_patterns or []
        self.reject_command_patterns = reject_command_patterns or []

    def validate_path(self, path: str, operation: str = "read") -> ValidationResult:
        for pattern in self.reject_path_patterns:
            if pattern in path:
                return ValidationResult(
                    False, f"path matches blocked pattern: {pattern}"
                )
        return ValidationResult(True, "OK")

    def validate_command(self, command: str) -> ValidationResult:
        for pattern in self.reject_command_patterns:
            if pattern in command:
                return ValidationResult(
                    False, f"command matches blocked pattern: {pattern}"
                )
        return ValidationResult(True, "OK")


class _MockApproval:
    """模拟审批器，记录调用并按预设返回审批结果。"""

    def __init__(self, approved: bool = True) -> None:
        self.approved = approved
        self.calls: list[tuple[str, dict[str, Any]]] = []

    async def request_approval(self, operation: str, details: dict[str, Any]) -> bool:
        self.calls.append((operation, details))
        return self.approved


def _count_numbered_lines(output: str) -> int:
    """统计工具输出中带行号的行数（含 '→' 的行）。"""
    return sum(1 for line in output.splitlines() if "→" in line)


# ============================================================================
# ReadFileTool 测试
# ============================================================================


class TestReadFileTool:
    """ReadFileTool 测试：正常/边界/错误路径。"""

    @pytest.mark.parametrize(
        "content,expected_lines",
        [
            ("line1\nline2\n", 3),  # 末尾换行产生空行
            ("single line", 1),
            ("", 1),  # 空文件仍输出 1 个空行号
            ("a\nb\nc", 3),  # 无末尾换行
        ],
    )
    async def test_read_normal_file(
        self, tmp_path: Path, content: str, expected_lines: int
    ) -> None:
        """正常读取文件，验证行号格式与行数。"""
        file_path = tmp_path / "test.txt"
        file_path.write_text(content, encoding="utf-8")
        tool = ReadFileTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "test.txt"})
        assert isinstance(result, ToolResult)
        assert result.success
        assert result.data.startswith("Read file: test.txt")
        assert _count_numbered_lines(result.data) == expected_lines

    @pytest.mark.parametrize(
        "content,description,expect_success",
        [
            ("", "empty file", True),
            ("x" * 100000, "very long content", True),
            ("Hello 世界 🌍", "unicode content", True),
        ],
        ids=["empty", "long", "unicode"],
    )
    async def test_read_file_various_contents(
        self, tmp_path: Path, content: str, description: str, expect_success: bool
    ) -> None:
        """各种内容类型的文件读取：空文件、超长内容、Unicode。"""
        file_path = tmp_path / "test.txt"
        file_path.write_text(content, encoding="utf-8")
        tool = ReadFileTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "test.txt"})
        assert isinstance(result, ToolResult)
        assert result.success == expect_success

    @pytest.mark.parametrize(
        "binary_content,description",
        [
            pytest.param(b"\x00\x01\x02", "pure_binary", id="pure_binary"),
            pytest.param(b"hello\x00world", "mixed_binary", id="mixed_binary"),
        ],
    )
    async def test_read_binary_file_skipped(
        self, tmp_path: Path, binary_content: bytes, description: str
    ) -> None:
        """二进制文件（含 \\x00）被跳过，返回错误。"""
        file_path = tmp_path / "binary.bin"
        file_path.write_bytes(binary_content)
        tool = ReadFileTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "binary.bin"})
        assert isinstance(result, ToolResult)
        assert not result.success
        assert "binary" in result.error.lower()

    async def test_read_large_file_truncated(self, tmp_path: Path) -> None:
        """超过 100KB 的文件被截断。"""
        file_path = tmp_path / "large.txt"
        # 写入 101KB 内容
        content = "a" * (101 * 1024)
        file_path.write_text(content, encoding="utf-8")
        tool = ReadFileTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "large.txt"})
        assert isinstance(result, ToolResult)
        assert result.success
        assert "truncated" in result.data

    async def test_read_nonexistent_file(self, tmp_path: Path) -> None:
        """读取不存在的文件返回错误。"""
        tool = ReadFileTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "nonexistent.txt"})
        assert isinstance(result, ToolResult)
        assert not result.success
        assert "not found" in result.error.lower()

    async def test_read_sandbox_rejected(self, tmp_path: Path) -> None:
        """sandbox 拒绝路径时返回错误。"""
        file_path = tmp_path / "test.txt"
        file_path.write_text("hello", encoding="utf-8")
        tool = ReadFileTool(workspace_root=str(tmp_path))
        sandbox = _MockSandbox(reject_path_patterns=["test.txt"])
        result = await tool.execute({"path": "test.txt"}, sandbox=sandbox)
        assert isinstance(result, ToolResult)
        assert not result.success
        assert "validation failed" in result.error


# ============================================================================
# WriteFileTool 测试
# ============================================================================


class TestWriteFileTool:
    """WriteFileTool 测试：正常/边界/错误路径。"""

    async def test_write_normal(self, tmp_path: Path) -> None:
        """正常写入文件。"""
        tool = WriteFileTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "out.txt", "content": "hello\nworld\n"})
        assert isinstance(result, ToolResult)
        assert result.success
        assert "File written" in result.data
        assert (tmp_path / "out.txt").read_text(encoding="utf-8") == "hello\nworld\n"

    async def test_write_creates_parent_dir(self, tmp_path: Path) -> None:
        """写入时自动创建父目录。"""
        tool = WriteFileTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "sub/dir/out.txt", "content": "nested"})
        assert isinstance(result, ToolResult)
        assert result.success
        assert "File written" in result.data
        nested_path = tmp_path / "sub" / "dir" / "out.txt"
        assert nested_path.read_text(encoding="utf-8") == "nested"

    async def test_write_path_escape_rejected(self, tmp_path: Path) -> None:
        """sandbox 拒绝路径逃逸（.. 路径）。"""
        tool = WriteFileTool(workspace_root=str(tmp_path))
        sandbox = _MockSandbox(reject_path_patterns=[".."])
        result = await tool.execute(
            {"path": "../escape.txt", "content": "evil"},
            sandbox=sandbox,
        )
        assert isinstance(result, ToolResult)
        assert not result.success
        assert "validation failed" in result.error
        # 确保文件未被写入
        assert not (tmp_path.parent / "escape.txt").exists()

    @pytest.mark.parametrize(
        "approved,expect_success",
        [
            pytest.param(False, False, id="rejected"),
            pytest.param(True, True, id="approved"),
        ],
    )
    async def test_write_approval(
        self, tmp_path: Path, approved: bool, expect_success: bool
    ) -> None:
        """审批结果决定写入是否执行。"""
        tool = WriteFileTool(workspace_root=str(tmp_path))
        approval = _MockApproval(approved=approved)
        result = await tool.execute(
            {"path": "out.txt", "content": "data"},
            approval=approval,
        )
        assert isinstance(result, ToolResult)
        assert result.success == expect_success
        if expect_success:
            assert "File written" in result.data
            assert len(approval.calls) == 1
            assert approval.calls[0][0] == "file_write"
        else:
            assert "not approved" in result.error
            assert not (tmp_path / "out.txt").exists()


# ============================================================================
# EditFileTool 测试
# ============================================================================


class TestEditFileTool:
    """EditFileTool 测试：正常/边界/错误路径。"""

    async def test_unique_match_replace(self, tmp_path: Path) -> None:
        """唯一匹配时成功替换。"""
        file_path = tmp_path / "edit.txt"
        file_path.write_text("foo bar baz", encoding="utf-8")
        tool = EditFileTool(workspace_root=str(tmp_path))
        result = await tool.execute(
            {"path": "edit.txt", "old_string": "bar", "new_string": "qux"}
        )
        assert isinstance(result, ToolResult)
        assert result.success
        assert "File edited" in result.data
        assert file_path.read_text(encoding="utf-8") == "foo qux baz"

    @pytest.mark.parametrize(
        "file_content,old_string,error_keyword",
        [
            pytest.param("foo bar baz", "xyz", "not found", id="zero_match"),
            pytest.param("foo foo foo", "foo", "3 times", id="multiple_match"),
        ],
    )
    async def test_edit_match_failure(
        self, tmp_path: Path, file_content: str, old_string: str, error_keyword: str
    ) -> None:
        """零匹配或多次匹配时返回错误，文件未被修改。"""
        file_path = tmp_path / "edit.txt"
        file_path.write_text(file_content, encoding="utf-8")
        tool = EditFileTool(workspace_root=str(tmp_path))
        result = await tool.execute(
            {"path": "edit.txt", "old_string": old_string, "new_string": "qux"}
        )
        assert isinstance(result, ToolResult)
        assert not result.success
        assert error_keyword in result.error.lower()
        assert file_path.read_text(encoding="utf-8") == file_content

    async def test_edit_nonexistent_file(self, tmp_path: Path) -> None:
        """编辑不存在的文件返回错误。"""
        tool = EditFileTool(workspace_root=str(tmp_path))
        result = await tool.execute(
            {"path": "nope.txt", "old_string": "a", "new_string": "b"}
        )
        assert isinstance(result, ToolResult)
        assert not result.success
        assert "not found" in result.error.lower()

    async def test_edit_approval_rejected(self, tmp_path: Path) -> None:
        """编辑审批被拒绝时返回错误。"""
        file_path = tmp_path / "edit.txt"
        file_path.write_text("foo bar", encoding="utf-8")
        tool = EditFileTool(workspace_root=str(tmp_path))
        approval = _MockApproval(approved=False)
        result = await tool.execute(
            {"path": "edit.txt", "old_string": "foo", "new_string": "baz"},
            approval=approval,
        )
        assert isinstance(result, ToolResult)
        assert not result.success
        assert "not approved" in result.error
        # 文件未被修改
        assert file_path.read_text(encoding="utf-8") == "foo bar"


# ============================================================================
# ListFilesTool 测试
# ============================================================================


class TestListFilesTool:
    """ListFilesTool 测试：正常/边界/错误路径。"""

    async def test_tree_structure(self, tmp_path: Path) -> None:
        """正常目录树结构输出。"""
        (tmp_path / "file1.txt").write_text("a", encoding="utf-8")
        (tmp_path / "file2.py").write_text("b", encoding="utf-8")
        (tmp_path / "subdir").mkdir()
        (tmp_path / "subdir" / "nested.txt").write_text("c", encoding="utf-8")
        tool = ListFilesTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "."})
        assert isinstance(result, ToolResult)
        assert result.success
        assert "Listed" in result.data
        assert "file1.txt" in result.data
        assert "file2.py" in result.data
        assert "subdir/" in result.data
        assert "nested.txt" in result.data

    async def test_depth_limit(self, tmp_path: Path) -> None:
        """深度限制生效，深层文件不显示。"""
        (tmp_path / "a").mkdir()
        (tmp_path / "a" / "b").mkdir()
        (tmp_path / "a" / "b" / "deep.txt").write_text("x", encoding="utf-8")
        tool = ListFilesTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": ".", "max_depth": 1})
        assert isinstance(result, ToolResult)
        assert result.success
        assert "a/" in result.data
        # depth=1 时不应显示 deep.txt
        assert "deep.txt" not in result.data

    async def test_empty_dir(self, tmp_path: Path) -> None:
        """空目录返回空提示。"""
        tool = ListFilesTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "."})
        assert isinstance(result, ToolResult)
        assert result.success
        assert "0 entries" in result.data
        assert "empty" in result.data.lower()

    async def test_ignore_dirs(self, tmp_path: Path) -> None:
        """忽略目录被过滤。"""
        (tmp_path / "normal.txt").write_text("a", encoding="utf-8")
        (tmp_path / "__pycache__").mkdir()
        (tmp_path / "__pycache__" / "cache.pyc").write_text("x", encoding="utf-8")
        tool = ListFilesTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "."})
        assert isinstance(result, ToolResult)
        assert result.success
        assert "normal.txt" in result.data
        assert "__pycache__" not in result.data


# ============================================================================
# ShellExecTool 测试
# ============================================================================


class TestShellExecTool:
    """ShellExecTool 测试：正常/边界/错误路径。"""

    async def test_normal_command(self, tmp_path: Path) -> None:
        """正常命令执行并捕获输出。"""
        tool = ShellExecTool(workspace_root=str(tmp_path))
        # echo 在 Windows cmd 和 Unix shell 都可用
        result = await tool.execute({"command": "echo hello_codepilot"})
        assert isinstance(result, ToolResult)
        assert result.success
        assert "Exit code: 0" in result.data
        assert "hello_codepilot" in result.data

    async def test_timeout(self, tmp_path: Path) -> None:
        """超时命令被终止并返回超时错误。"""
        tool = ShellExecTool(workspace_root=str(tmp_path))
        # 跨平台睡眠命令
        result = await tool.execute(
            {
                "command": f'"{sys.executable}" -c "import time; time.sleep(10)"',
                "timeout": 1,
            }
        )
        assert isinstance(result, ToolResult)
        assert not result.success
        assert "timed out" in result.error

    async def test_interactive_rejected(self, tmp_path: Path) -> None:
        """交互式命令被拒绝。"""
        tool = ShellExecTool(workspace_root=str(tmp_path))
        result = await tool.execute({"command": "vim somefile"})
        assert isinstance(result, ToolResult)
        assert not result.success
        assert "interactive" in result.error.lower()

    async def test_chain_blacklist(self, tmp_path: Path) -> None:
        """sandbox 拒绝含黑名单模式的链式命令。"""
        tool = ShellExecTool(workspace_root=str(tmp_path))
        sandbox = _MockSandbox(reject_command_patterns=["rm -rf"])
        result = await tool.execute(
            {"command": "ls && rm -rf /"},
            sandbox=sandbox,
        )
        assert isinstance(result, ToolResult)
        assert not result.success
        assert "validation failed" in result.error

    async def test_approval_rejected(self, tmp_path: Path) -> None:
        """命令审批被拒绝时返回错误。"""
        tool = ShellExecTool(workspace_root=str(tmp_path))
        approval = _MockApproval(approved=False)
        result = await tool.execute(
            {"command": "echo hi"},
            approval=approval,
        )
        assert isinstance(result, ToolResult)
        assert not result.success
        assert "not approved" in result.error


# ============================================================================
# SearchCodeTool 测试
# ============================================================================


class TestSearchCodeTool:
    """SearchCodeTool 测试：正常/边界/错误路径。"""

    async def test_regex_match(self, tmp_path: Path) -> None:
        """正则匹配返回正确结果。"""
        (tmp_path / "a.py").write_text("def foo():\n    pass\n", encoding="utf-8")
        (tmp_path / "b.py").write_text("def bar():\n    return 1\n", encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        result = await tool.execute({"pattern": "def \\w+"})
        assert isinstance(result, ToolResult)
        assert result.success
        assert "Found" in result.data
        assert "a.py" in result.data
        assert "b.py" in result.data
        assert "def foo" in result.data
        assert "def bar" in result.data

    async def test_fnmatch_filter(self, tmp_path: Path) -> None:
        """include glob 过滤文件类型。"""
        (tmp_path / "a.py").write_text("target_line\n", encoding="utf-8")
        (tmp_path / "b.txt").write_text("target_line\n", encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        result = await tool.execute({"pattern": "target", "include": "*.py"})
        assert isinstance(result, ToolResult)
        assert result.success
        assert "a.py" in result.data
        # b.txt 被 include 过滤掉
        assert "b.txt" not in result.data

    async def test_zero_results(self, tmp_path: Path) -> None:
        """无匹配时返回 0 结果。"""
        (tmp_path / "a.py").write_text("hello world\n", encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        result = await tool.execute({"pattern": "nonexistent_pattern_xyz"})
        assert isinstance(result, ToolResult)
        assert result.success
        assert "0 matches" in result.data

    async def test_invalid_regex(self, tmp_path: Path) -> None:
        """无效正则返回错误。"""
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        result = await tool.execute({"pattern": "[invalid"})
        assert isinstance(result, ToolResult)
        assert not result.success
        assert "regex" in result.error.lower()

    async def test_search_skips_binary(self, tmp_path: Path) -> None:
        """搜索跳过二进制文件。"""
        (tmp_path / "a.py").write_text("target_line\n", encoding="utf-8")
        (tmp_path / "b.bin").write_bytes(b"target\x00binary")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        result = await tool.execute({"pattern": "target"})
        assert isinstance(result, ToolResult)
        assert result.success
        assert "a.py" in result.data
        assert "b.bin" not in result.data


# ============================================================================
# GetContextTool 测试
# ============================================================================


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


# ============================================================================
# 跨工具缺失参数 parametrize 测试
# ============================================================================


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


# ============================================================================
# ToolRegistry 测试
# ============================================================================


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


# ============================================================================
# 扩展测试：命令注入、超时、stderr、非零退出、环境变量、截断、启动失败
# ============================================================================


class TestShellExecExtended:
    """ShellExecTool 扩展测试：注入防护、输出捕获、边界路径。"""

    async def test_command_injection_semicolon_extended(self, tmp_path: Path) -> None:
        """sandbox 拒绝含分号的链式命令。"""
        tool = ShellExecTool(workspace_root=str(tmp_path))
        sandbox = _MockSandbox(reject_command_patterns=[";"])
        result = await tool.execute({"command": "echo a; echo b"}, sandbox=sandbox)
        assert isinstance(result, ToolResult)
        assert not result.success
        assert "validation failed" in result.error

    async def test_command_injection_pipe_extended(self, tmp_path: Path) -> None:
        """sandbox 拒绝含管道的链式命令。"""
        tool = ShellExecTool(workspace_root=str(tmp_path))
        sandbox = _MockSandbox(reject_command_patterns=["|"])
        result = await tool.execute({"command": "echo a | cat"}, sandbox=sandbox)
        assert isinstance(result, ToolResult)
        assert not result.success
        assert "validation failed" in result.error

    async def test_command_injection_and_extended(self, tmp_path: Path) -> None:
        """sandbox 拒绝含 && 的链式命令。"""
        tool = ShellExecTool(workspace_root=str(tmp_path))
        sandbox = _MockSandbox(reject_command_patterns=["&&"])
        result = await tool.execute({"command": "echo a && echo b"}, sandbox=sandbox)
        assert isinstance(result, ToolResult)
        assert not result.success
        assert "validation failed" in result.error

    async def test_command_timeout_extended(self, tmp_path: Path) -> None:
        """超时命令被终止并返回超时错误。"""
        tool = ShellExecTool(workspace_root=str(tmp_path))
        result = await tool.execute(
            {
                "command": f'"{sys.executable}" -c "import time; time.sleep(10)"',
                "timeout": 1,
            }
        )
        assert isinstance(result, ToolResult)
        assert not result.success
        assert "timed out" in result.error

    async def test_command_stderr_output_extended(self, tmp_path: Path) -> None:
        """命令写入 stderr 时被正确捕获。"""
        tool = ShellExecTool(workspace_root=str(tmp_path))
        result = await tool.execute(
            {
                "command": (
                    f'"{sys.executable}" -c "import sys; '
                    f"sys.stderr.write('stderr_test_msg')\""
                )
            }
        )
        assert isinstance(result, ToolResult)
        assert result.success
        assert "--- stderr ---" in result.data
        assert "stderr_test_msg" in result.data

    async def test_command_nonzero_exit_extended(self, tmp_path: Path) -> None:
        """命令以非零退出码结束时仍返回成功（exit code 在 data 中）。"""
        tool = ShellExecTool(workspace_root=str(tmp_path))
        result = await tool.execute(
            {"command": f'"{sys.executable}" -c "import sys; sys.exit(3)"'}
        )
        assert isinstance(result, ToolResult)
        assert result.success
        assert "Exit code: 3" in result.data

    async def test_command_env_vars_extended(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """命令能读取继承的环境变量。"""
        monkeypatch.setenv("CODEPILOT_TEST_VAR", "test_value_123")
        tool = ShellExecTool(workspace_root=str(tmp_path))
        result = await tool.execute(
            {
                "command": (
                    f'"{sys.executable}" -c "import os; '
                    f"print(os.environ.get('CODEPILOT_TEST_VAR', 'unset'))\""
                )
            }
        )
        assert isinstance(result, ToolResult)
        assert result.success
        assert "test_value_123" in result.data

    async def test_output_truncation_lines_extended(self, tmp_path: Path) -> None:
        """超过 200 行的输出被截断并标记 [output truncated]。"""
        tool = ShellExecTool(workspace_root=str(tmp_path))
        # 生成 250 行输出
        result = await tool.execute(
            {
                "command": (
                    f'"{sys.executable}" -c "'
                    f'print(chr(10).join(str(i) for i in range(250)))"'
                )
            }
        )
        assert isinstance(result, ToolResult)
        assert result.success
        assert "[output truncated]" in result.data

    async def test_command_start_oserror_extended(self, tmp_path: Path) -> None:
        """工作目录不存在时启动命令失败返回错误。"""
        tool = ShellExecTool(
            workspace_root=str(tmp_path / "nonexistent" / "deep" / "path")
        )
        result = await tool.execute({"command": "echo hi"})
        assert isinstance(result, ToolResult)
        assert not result.success
        assert "starting command" in result.error
