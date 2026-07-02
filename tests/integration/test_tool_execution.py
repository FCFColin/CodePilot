"""工具执行集成测试。

在真实临时目录中执行工具，验证端到端的文件 I/O 和命令执行行为。
使用 tmp_path fixture 隔离文件系统，不写死路径。
"""

from __future__ import annotations

from pathlib import Path

from codepilot.agent.tool_executor import ToolExecutor
from codepilot.providers.base import ToolCall
from codepilot.security.approval import ApprovalManager
from codepilot.security.sandbox import Sandbox
from codepilot.tools._impl.file_edit import EditFileTool
from codepilot.tools._impl.file_read import ReadFileTool
from codepilot.tools._impl.file_write import WriteFileTool
from codepilot.tools._impl.list_files import ListFilesTool
from codepilot.tools.registry import ToolRegistry, ToolResult
from codepilot.tools._impl.shell_exec import ShellExecTool


class TestToolExecution:
    """工具执行集成测试：在真实临时目录中验证工具行为。"""

    async def test_write_then_read_consistency(self, tmp_path: Path) -> None:
        """write_file 然后 read_file 验证内容一致。"""
        content = "line1\nline2\nline3\n"
        write_tool = WriteFileTool(workspace_root=str(tmp_path))
        read_tool = ReadFileTool(workspace_root=str(tmp_path))

        # 写入文件
        write_result = await write_tool.execute(
            {"path": "data.txt", "content": content}
        )
        assert isinstance(write_result, ToolResult)
        assert write_result.success
        assert "File written" in write_result.data

        # 读取文件
        read_result = await read_tool.execute({"path": "data.txt"})
        assert isinstance(read_result, ToolResult)
        assert read_result.success
        assert "Read file: data.txt" in read_result.data
        # 验证内容一致（带行号显示）
        assert "line1" in read_result.data
        assert "line2" in read_result.data
        assert "line3" in read_result.data

        # 验证磁盘内容
        assert (tmp_path / "data.txt").read_text(encoding="utf-8") == content

    async def test_edit_file_replacement(self, tmp_path: Path) -> None:
        """执行 edit_file 验证替换结果。"""
        file_path = tmp_path / "edit_target.txt"
        file_path.write_text("foo bar baz\nsecond line", encoding="utf-8")

        edit_tool = EditFileTool(workspace_root=str(tmp_path))
        result = await edit_tool.execute(
            {
                "path": "edit_target.txt",
                "old_string": "bar",
                "new_string": "qux",
            }
        )

        assert isinstance(result, ToolResult)
        assert result.success
        assert "File edited" in result.data
        assert "1 replacement" in result.data
        # 验证替换结果
        updated = file_path.read_text(encoding="utf-8")
        assert "foo qux baz" in updated
        assert "bar" not in updated
        assert "second line" in updated

    async def test_list_files_tree(self, tmp_path: Path) -> None:
        """执行 list_files 验证目录树结构。"""
        # 创建目录结构
        (tmp_path / "file1.txt").write_text("a", encoding="utf-8")
        (tmp_path / "file2.py").write_text("b", encoding="utf-8")
        (tmp_path / "subdir").mkdir()
        (tmp_path / "subdir" / "nested.txt").write_text("c", encoding="utf-8")

        list_tool = ListFilesTool(workspace_root=str(tmp_path))
        result = await list_tool.execute({"path": ".", "max_depth": 3})

        assert isinstance(result, ToolResult)
        assert result.success
        assert "Listed" in result.data
        # 验证文件和目录出现在树中
        assert "file1.txt" in result.data
        assert "file2.py" in result.data
        assert "subdir/" in result.data
        assert "nested.txt" in result.data
        # 验证树形连接符
        assert "├──" in result.data or "└──" in result.data

    async def test_shell_exec_output(self, tmp_path: Path) -> None:
        """执行 shell_exec 验证命令输出。"""
        shell_tool = ShellExecTool(workspace_root=str(tmp_path))
        # echo 在 Windows cmd 和 Unix shell 都可用
        result = await shell_tool.execute(
            {"command": "echo codepilot_integration_test"}
        )

        assert isinstance(result, ToolResult)
        assert result.success
        assert "Exit code: 0" in result.data
        assert "codepilot_integration_test" in result.data
        assert "--- stdout ---" in result.data

    async def test_write_creates_nested_dirs(self, tmp_path: Path) -> None:
        """write_file 自动创建嵌套父目录。"""
        write_tool = WriteFileTool(workspace_root=str(tmp_path))

        result = await write_tool.execute(
            {"path": "deep/nested/dir/file.txt", "content": "nested content"}
        )

        assert isinstance(result, ToolResult)
        assert result.success
        assert "File written" in result.data
        nested_file = tmp_path / "deep" / "nested" / "dir" / "file.txt"
        assert nested_file.exists()
        assert nested_file.read_text(encoding="utf-8") == "nested content"

    async def test_edit_then_read_verification(self, tmp_path: Path) -> None:
        """edit_file 后 read_file 验证修改生效。"""
        file_path = tmp_path / "config.txt"
        file_path.write_text("debug=false\nport=8080\nhost=localhost", encoding="utf-8")

        edit_tool = EditFileTool(workspace_root=str(tmp_path))
        read_tool = ReadFileTool(workspace_root=str(tmp_path))

        # 编辑：将 debug=false 改为 debug=true
        edit_result = await edit_tool.execute(
            {
                "path": "config.txt",
                "old_string": "debug=false",
                "new_string": "debug=true",
            }
        )
        assert isinstance(edit_result, ToolResult)
        assert edit_result.success
        assert "File edited" in edit_result.data

        # 读取验证
        read_result = await read_tool.execute({"path": "config.txt"})
        assert isinstance(read_result, ToolResult)
        assert read_result.success
        assert "debug=true" in read_result.data
        assert "debug=false" not in read_result.data
        assert "port=8080" in read_result.data


class TestSecurityChainIntegration:
    """Integration test: real Sandbox + ApprovalManager security chain."""

    async def test_sandbox_blocks_absolute_path_outside_workspace(
        self, tmp_path: Path
    ) -> None:
        """Sandbox blocks /etc/passwd access."""
        sandbox = Sandbox(workspace_root=str(tmp_path), blocked_paths=[])
        approval = ApprovalManager(auto_approve_read=True)
        approval.enable_yolo_mode()
        registry = ToolRegistry()
        registry.register(ReadFileTool(workspace_root=str(tmp_path)))
        executor = ToolExecutor(registry, sandbox=sandbox, approval=approval)
        tool_call = ToolCall(
            id="tc1", name="read_file", arguments={"path": "/etc/passwd"}
        )
        result = await executor.execute(tool_call)
        assert not result.success

    async def test_sandbox_blocks_parent_traversal(self, tmp_path: Path) -> None:
        """Sandbox blocks ../../../etc/passwd traversal."""
        sandbox = Sandbox(workspace_root=str(tmp_path), blocked_paths=[])
        approval = ApprovalManager(auto_approve_read=True)
        approval.enable_yolo_mode()
        registry = ToolRegistry()
        registry.register(ReadFileTool(workspace_root=str(tmp_path)))
        executor = ToolExecutor(registry, sandbox=sandbox, approval=approval)
        tool_call = ToolCall(
            id="tc2", name="read_file", arguments={"path": "../../../etc/passwd"}
        )
        result = await executor.execute(tool_call)
        assert not result.success

    async def test_sandbox_allows_workspace_internal(self, tmp_path: Path) -> None:
        """Sandbox allows reading files within workspace."""
        (tmp_path / "safe.txt").write_text("hello world", encoding="utf-8")
        sandbox = Sandbox(workspace_root=str(tmp_path), blocked_paths=[])
        approval = ApprovalManager(auto_approve_read=True)
        registry = ToolRegistry()
        registry.register(ReadFileTool(workspace_root=str(tmp_path)))
        executor = ToolExecutor(registry, sandbox=sandbox, approval=approval)
        tool_call = ToolCall(id="tc3", name="read_file", arguments={"path": "safe.txt"})
        result = await executor.execute(tool_call)
        assert result.success
        assert "hello" in result.data

    async def test_write_with_yolo_approval(self, tmp_path: Path) -> None:
        """Write succeeds with YOLO mode auto-approval."""
        sandbox = Sandbox(workspace_root=str(tmp_path), blocked_paths=[])
        approval = ApprovalManager(require_approval_for=["file_write"])
        approval.enable_yolo_mode()
        registry = ToolRegistry()
        registry.register(WriteFileTool(workspace_root=str(tmp_path)))
        executor = ToolExecutor(registry, sandbox=sandbox, approval=approval)
        tool_call = ToolCall(
            id="tc4",
            name="write_file",
            arguments={"path": "out.txt", "content": "test"},
        )
        result = await executor.execute(tool_call)
        assert result.success
        assert (tmp_path / "out.txt").read_text(encoding="utf-8") == "test"
