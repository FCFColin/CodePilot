"""扩展工具测试：覆盖未覆盖的代码路径。

针对 file_edit、list_files、search_code、web_fetch、diagnose 五个工具，
补充测试以提升覆盖率。使用 tmp_path fixture 隔离文件系统，不写死路径。
"""

from __future__ import annotations

from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

from codepilot.exceptions import ToolError
from codepilot.security.sandbox import ValidationResult
from codepilot.tools.diagnose import DiagnoseTool
from codepilot.tools.file_edit import EditFileTool
from codepilot.tools.list_files import ListFilesTool
from codepilot.tools.search_code import SearchCodeTool
from codepilot.tools.web_fetch import WebFetchTool

# ============================================================================
# 辅助类：mock sandbox 与 approval（复用 test_tools.py 模式）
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


# ============================================================================
# EditFileTool 扩展测试
# ============================================================================


class TestEditFileToolExtended:
    """EditFileTool 扩展测试：sandbox 拒绝、权限错误、编码、原子写入。"""

    async def test_edit_sandbox_rejected(self, tmp_path: Path) -> None:
        """sandbox 拒绝路径时返回错误，文件未被修改。"""
        file_path = tmp_path / "edit.txt"
        file_path.write_text("foo bar", encoding="utf-8")
        tool = EditFileTool(workspace_root=str(tmp_path))
        sandbox = _MockSandbox(reject_path_patterns=["edit.txt"])
        result = await tool.execute(
            {"path": "edit.txt", "old_string": "foo", "new_string": "baz"},
            sandbox=sandbox,
        )
        assert not result.success
        assert "validation failed" in result.error
        # 文件未被修改
        assert file_path.read_text(encoding="utf-8") == "foo bar"

    async def test_edit_permission_error_on_read(self, tmp_path: Path) -> None:
        """读取文件时遇到 PermissionError 返回错误（OSError 路径）。"""
        file_path = tmp_path / "edit.txt"
        file_path.write_text("foo bar", encoding="utf-8")
        tool = EditFileTool(workspace_root=str(tmp_path))

        with patch.object(
            tool,
            "_read_file",
            side_effect=ToolError("读取文件失败: permission denied"),
        ):
            result = await tool.execute(
                {"path": "edit.txt", "old_string": "foo", "new_string": "baz"},
            )
        assert not result.success
        assert "editing file" in result.error
        assert "permission denied" in result.error

    async def test_edit_non_utf8_content_handled(self, tmp_path: Path) -> None:
        """非 UTF-8 内容的文件仍可编辑（errors='replace' 替换坏字节）。"""
        file_path = tmp_path / "edit.txt"
        # 写入含无效 UTF-8 字节的内容
        file_path.write_bytes(b"foo \xff\xfe bar")
        tool = EditFileTool(workspace_root=str(tmp_path))
        result = await tool.execute(
            {"path": "edit.txt", "old_string": "foo", "new_string": "baz"},
        )
        assert result.success
        # 验证替换成功（坏字节被替换为 U+FFFD）
        content = file_path.read_text(encoding="utf-8", errors="replace")
        assert content.startswith("baz")

    async def test_edit_atomic_write_preserves_original_on_failure(
        self, tmp_path: Path
    ) -> None:
        """写入失败时原文件内容保持不变（原子写入：tempfile + os.replace）。"""
        file_path = tmp_path / "edit.txt"
        original_content = "foo bar"
        file_path.write_text(original_content, encoding="utf-8")
        tool = EditFileTool(workspace_root=str(tmp_path))

        with patch(
            "codepilot.tools.file_edit.os.replace",
            side_effect=OSError("replace failed"),
        ):
            result = await tool.execute(
                {"path": "edit.txt", "old_string": "foo", "new_string": "baz"},
            )
        assert not result.success
        assert "editing file" in result.error
        # 原文件内容未被修改（原子写入保证）
        assert file_path.read_text(encoding="utf-8") == original_content


# ============================================================================
# ListFilesTool 扩展测试
# ============================================================================


class TestListFilesToolExtended:
    """ListFilesTool 扩展测试：空目录、深嵌套、忽略、深度限制、不存在。"""

    async def test_empty_directory_returns_empty_hint(self, tmp_path: Path) -> None:
        """空目录返回 0 entries 提示。"""
        tool = ListFilesTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "."})
        assert result.success
        assert "0 entries" in result.data
        assert "empty" in result.data.lower()

    async def test_deep_nesting_5_plus_levels(self, tmp_path: Path) -> None:
        """5+ 层嵌套目录正确显示。"""
        current = tmp_path
        for i in range(6):
            current = current / f"level{i}"
            current.mkdir()
            (current / "file.txt").write_text("x", encoding="utf-8")
        tool = ListFilesTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": ".", "max_depth": 10})
        assert result.success
        assert "level0/" in result.data
        assert "level5/" in result.data

    async def test_ignore_git_directory(self, tmp_path: Path) -> None:
        """.git 目录被默认忽略。"""
        (tmp_path / "normal.txt").write_text("a", encoding="utf-8")
        (tmp_path / ".git").mkdir()
        (tmp_path / ".git" / "config").write_text("x", encoding="utf-8")
        tool = ListFilesTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "."})
        assert result.success
        assert "normal.txt" in result.data
        assert ".git" not in result.data

    async def test_ignore_pycache_directory(self, tmp_path: Path) -> None:
        """__pycache__ 目录被默认忽略。"""
        (tmp_path / "app.py").write_text("a", encoding="utf-8")
        (tmp_path / "__pycache__").mkdir()
        (tmp_path / "__pycache__" / "app.cpython-311.pyc").write_text(
            "x", encoding="utf-8"
        )
        tool = ListFilesTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "."})
        assert result.success
        assert "app.py" in result.data
        assert "__pycache__" not in result.data

    async def test_max_depth_limit_hides_deep_entries(self, tmp_path: Path) -> None:
        """max_depth 限制深层目录显示。"""
        (tmp_path / "a").mkdir()
        (tmp_path / "a" / "b").mkdir()
        (tmp_path / "a" / "b" / "c").mkdir()
        (tmp_path / "a" / "b" / "c" / "deep.txt").write_text("x", encoding="utf-8")
        tool = ListFilesTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": ".", "max_depth": 2})
        assert result.success
        assert "a/" in result.data
        assert "b/" in result.data
        # depth=2 时不应显示 deep.txt（在第 3 层）
        assert "deep.txt" not in result.data

    async def test_nonexistent_directory_returns_empty(self, tmp_path: Path) -> None:
        """不存在的目录返回空提示（非错误）。"""
        tool = ListFilesTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": "nonexistent_dir"})
        assert result.success
        assert "0 entries" in result.data

    async def test_sandbox_rejected(self, tmp_path: Path) -> None:
        """sandbox 拒绝路径时返回错误。"""
        (tmp_path / "file.txt").write_text("a", encoding="utf-8")
        tool = ListFilesTool(workspace_root=str(tmp_path))
        sandbox = _MockSandbox(reject_path_patterns=["blocked"])
        result = await tool.execute({"path": "blocked_dir"}, sandbox=sandbox)
        assert not result.success
        assert "validation failed" in result.error

    async def test_truncation_at_max_entries(self, tmp_path: Path) -> None:
        """超过 200 个条目时截断显示。"""
        for i in range(210):
            (tmp_path / f"file_{i:03d}.txt").write_text("x", encoding="utf-8")
        tool = ListFilesTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": ".", "max_depth": 1})
        assert result.success
        assert "more entries" in result.data

    async def test_oserror_on_build_tree_handled(self, tmp_path: Path) -> None:
        """_build_tree 抛出 OSError 时返回错误。"""
        (tmp_path / "file.txt").write_text("a", encoding="utf-8")
        tool = ListFilesTool(workspace_root=str(tmp_path))
        with patch.object(
            tool,
            "_build_tree",
            side_effect=OSError("io error"),
        ):
            result = await tool.execute({"path": "."})
        assert not result.success
        assert "listing files" in result.error

    async def test_absolute_path_input(self, tmp_path: Path) -> None:
        """绝对路径输入正确解析。"""
        (tmp_path / "file.txt").write_text("a", encoding="utf-8")
        tool = ListFilesTool(workspace_root=str(tmp_path))
        result = await tool.execute({"path": str(tmp_path)})
        assert result.success
        assert "file.txt" in result.data


# ============================================================================
# SearchCodeTool 扩展测试
# ============================================================================


class TestSearchCodeToolExtended:
    """SearchCodeTool 扩展测试：正则注入、空结果、大文件、文件类型。"""

    async def test_regex_injection_safe(self, tmp_path: Path) -> None:
        """恶意正则模式（贪婪嵌套）不会导致崩溃。"""
        (tmp_path / "a.py").write_text("hello world\n", encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        # 恶意模式：贪婪匹配嵌套（ReDoS 风险模式）
        result = await tool.execute({"pattern": ".*.*.*.*"})
        assert result.success
        assert "Found" in result.data

    async def test_empty_results_message(self, tmp_path: Path) -> None:
        """无匹配时返回 0 结果提示。"""
        (tmp_path / "a.py").write_text("hello world\n", encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        result = await tool.execute({"pattern": "nonexistent_pattern_xyz_12345"})
        assert result.success
        assert "0 matches" in result.data

    async def test_large_file_search_completes(self, tmp_path: Path) -> None:
        """大文件搜索正常完成（10000 行）。"""
        file_path = tmp_path / "large.py"
        content = "\n".join(f"line {i}" for i in range(10000))
        file_path.write_text(content, encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        result = await tool.execute({"pattern": "line 5000"})
        assert result.success
        assert "line 5000" in result.data
        assert "large.py" in result.data

    async def test_invalid_regex_returns_error(self, tmp_path: Path) -> None:
        """无效正则返回错误。"""
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        # 未闭合的字符类
        result = await tool.execute({"pattern": "[unclosed"})
        assert not result.success
        assert "regex" in result.error.lower()

    async def test_multiple_file_type_filter(self, tmp_path: Path) -> None:
        """多种文件类型 include 过滤。"""
        (tmp_path / "a.py").write_text("target_line\n", encoding="utf-8")
        (tmp_path / "b.js").write_text("target_line\n", encoding="utf-8")
        (tmp_path / "c.txt").write_text("target_line\n", encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        result = await tool.execute({"pattern": "target", "include": "*.py,*.js"})
        assert result.success
        assert "a.py" in result.data
        assert "b.js" in result.data
        # c.txt 被 include 过滤掉
        assert "c.txt" not in result.data

    async def test_sandbox_rejected(self, tmp_path: Path) -> None:
        """sandbox 拒绝路径时返回错误。"""
        (tmp_path / "a.py").write_text("hello\n", encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        sandbox = _MockSandbox(reject_path_patterns=["blocked"])
        result = await tool.execute(
            {"pattern": "hello", "path": "blocked_dir"},
            sandbox=sandbox,
        )
        assert not result.success
        assert "validation failed" in result.error

    async def test_truncation_at_max_results(self, tmp_path: Path) -> None:
        """超过 max_results 时截断显示。"""
        file_path = tmp_path / "a.py"
        # 写入 60 行匹配内容，max_results=50
        content = "\n".join(f"target_line_{i}" for i in range(60))
        file_path.write_text(content, encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        result = await tool.execute({"pattern": "target_line", "max_results": 50})
        assert result.success
        assert "more matches" in result.data

    async def test_oserror_on_search_handled(self, tmp_path: Path) -> None:
        """_search 抛出 OSError 时返回错误。"""
        (tmp_path / "a.py").write_text("hello\n", encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        with patch.object(
            tool,
            "_search",
            side_effect=OSError("io error"),
        ):
            result = await tool.execute({"pattern": "hello"})
        assert not result.success
        assert "searching code" in result.error

    async def test_ignore_pycache_directory(self, tmp_path: Path) -> None:
        """__pycache__ 目录被搜索忽略。"""
        (tmp_path / "a.py").write_text("target_line\n", encoding="utf-8")
        (tmp_path / "__pycache__").mkdir()
        (tmp_path / "__pycache__" / "cache.py").write_text(
            "target_line\n", encoding="utf-8"
        )
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        result = await tool.execute({"pattern": "target"})
        assert result.success
        assert "a.py" in result.data
        # __pycache__ 下的文件不应出现
        assert "cache.py" not in result.data

    async def test_ignore_git_directory(self, tmp_path: Path) -> None:
        """.git 目录被搜索忽略。"""
        (tmp_path / "a.py").write_text("target_line\n", encoding="utf-8")
        (tmp_path / ".git").mkdir()
        (tmp_path / ".git" / "config.py").write_text("target_line\n", encoding="utf-8")
        tool = SearchCodeTool(workspace_root=str(tmp_path))
        result = await tool.execute({"pattern": "target"})
        assert result.success
        assert "a.py" in result.data
        assert "config.py" not in result.data


# ============================================================================
# WebFetchTool 扩展测试（SSRF 防护、URL 校验、重定向）
# ============================================================================


class TestWebFetchSSRFExtended:
    """WebFetchTool SSRF 防护扩展测试：localhost、内网 IP、端口、重定向。"""

    async def test_localhost_url_blocked(self) -> None:
        """localhost URL 被 SSRF 防护拦截。"""
        tool = WebFetchTool()
        with patch(
            "codepilot.tools.web_fetch._resolve_host",
            return_value=["127.0.0.1"],
        ):
            result = await tool.execute({"url": "http://localhost/"})
        assert not result.success
        assert "内网" in result.error or "保留" in result.error

    async def test_internal_ip_blocked(self) -> None:
        """内网 IP（192.168.x.x）被 SSRF 防护拦截。"""
        tool = WebFetchTool()
        with patch(
            "codepilot.tools.web_fetch._resolve_host",
            return_value=["192.168.1.1"],
        ):
            result = await tool.execute({"url": "http://192.168.1.1/"})
        assert not result.success
        assert "内网" in result.error or "保留" in result.error

    async def test_port_22_blocked(self) -> None:
        """非 HTTP 端口（22）被端口白名单拦截。"""
        tool = WebFetchTool()
        result = await tool.execute({"url": "http://example.com:22/"})
        assert not result.success
        assert "端口" in result.error

    async def test_redirect_to_file_protocol_not_followed(self) -> None:
        """重定向到 file:// 协议不被跟随（follow_redirects=False）。"""
        tool = WebFetchTool()
        mock_response = AsyncMock()
        mock_response.status_code = 302
        mock_response.headers = {
            "content-type": "text/html",
            "location": "file:///etc/passwd",
        }
        mock_response.text = "<html>redirect</html>"
        mock_response.url = "http://example.com/redirect"
        # 3xx 不抛异常
        mock_response.raise_for_status = lambda: None

        with (
            patch(
                "codepilot.tools.web_fetch.httpx.AsyncClient",
            ) as mock_client,
            patch(
                "codepilot.tools.web_fetch._resolve_host",
                return_value=["1.2.3.4"],
            ),
            patch(
                "codepilot.tools.web_fetch._is_private_ip",
                return_value=False,
            ),
        ):
            instance = mock_client.return_value
            instance.__aenter__ = AsyncMock(return_value=instance)
            instance.__aexit__ = AsyncMock(return_value=False)
            instance.get = AsyncMock(return_value=mock_response)

            result = await tool.execute({"url": "http://example.com/redirect"})

        # follow_redirects=False，不跟随重定向，直接返回 302 响应
        assert result.success
        assert "302" in result.data
        # 不应包含 file:// 内容
        assert "root:" not in result.data

    async def test_empty_url_rejected(self) -> None:
        """空 URL 被拒绝。"""
        tool = WebFetchTool()
        result = await tool.execute({"url": ""})
        assert not result.success
        assert "http://" in result.error

    async def test_invalid_url_format_rejected(self) -> None:
        """无效 URL 格式被拒绝。"""
        tool = WebFetchTool()
        result = await tool.execute({"url": "not a url"})
        assert not result.success
        assert "http://" in result.error


# ============================================================================
# DiagnoseTool 扩展测试
# ============================================================================


class TestDiagnoseToolExtended:
    """DiagnoseTool 扩展测试：依赖缺失、配置问题、检查通过、超时。"""

    async def test_linter_missing_dependency(self, tmp_path: Path) -> None:
        """linter 未安装时返回未安装提示（FileNotFoundError 路径）。"""
        file_path = tmp_path / "test.py"
        file_path.write_text("x = 1\n", encoding="utf-8")
        tool = DiagnoseTool(workspace_root=str(tmp_path))

        with patch(
            "codepilot.tools.diagnose.asyncio.create_subprocess_exec",
            side_effect=FileNotFoundError,
        ):
            result = await tool.execute(
                {
                    "error_description": "test error",
                    "file_path": str(file_path),
                    "run_linter": True,
                }
            )
        assert result.success
        assert "⚠️ ruff: 未安装" in result.data

    async def test_sandbox_rejection(self, tmp_path: Path) -> None:
        """sandbox 拒绝路径时返回错误（路径校验失败路径）。"""
        tool = DiagnoseTool(workspace_root=str(tmp_path))
        sandbox = _MockSandbox(reject_path_patterns=[".."])
        result = await tool.execute(
            {
                "error_description": "test error",
                "file_path": "../escape.py",
                "run_linter": False,
            },
            sandbox=sandbox,
        )
        assert not result.success
        assert "路径校验失败" in result.error

    async def test_all_checks_passing(self, tmp_path: Path) -> None:
        """所有检查通过时返回成功结果（linter exit code 0）。"""
        file_path = tmp_path / "clean.py"
        file_path.write_text("x = 1\n", encoding="utf-8")
        tool = DiagnoseTool(workspace_root=str(tmp_path))

        mock_proc = MagicMock()
        mock_proc.returncode = 0
        mock_proc.communicate = AsyncMock(return_value=(b"", b""))

        with patch(
            "codepilot.tools.diagnose.asyncio.create_subprocess_exec",
            return_value=mock_proc,
        ):
            result = await tool.execute(
                {
                    "error_description": "test error",
                    "file_path": str(file_path),
                    "run_linter": True,
                }
            )
        assert result.success
        assert "✅ 文件存在" in result.data
        assert "✅ ruff: 无问题" in result.data

    async def test_linter_timeout(self, tmp_path: Path) -> None:
        """linter 超时时返回超时提示（TimeoutError 路径）。"""
        file_path = tmp_path / "test.py"
        file_path.write_text("x = 1\n", encoding="utf-8")
        tool = DiagnoseTool(workspace_root=str(tmp_path))

        mock_proc = MagicMock()

        with (
            patch(
                "codepilot.tools.diagnose.asyncio.create_subprocess_exec",
                return_value=mock_proc,
            ),
            patch(
                "codepilot.tools.diagnose.asyncio.wait_for",
                side_effect=TimeoutError,
            ),
        ):
            result = await tool.execute(
                {
                    "error_description": "test error",
                    "file_path": str(file_path),
                    "run_linter": True,
                }
            )
        assert result.success
        assert "⏰ ruff: 超时" in result.data

    async def test_linter_finds_issues(self, tmp_path: Path) -> None:
        """linter 发现问题时返回问题详情（exit code 非 0 路径）。"""
        file_path = tmp_path / "test.py"
        file_path.write_text("x = 1\n", encoding="utf-8")
        tool = DiagnoseTool(workspace_root=str(tmp_path))

        mock_proc = MagicMock()
        mock_proc.returncode = 1
        mock_proc.communicate = AsyncMock(
            return_value=(b"test.py:1:1 F841 unused variable", b"")
        )

        with patch(
            "codepilot.tools.diagnose.asyncio.create_subprocess_exec",
            return_value=mock_proc,
        ):
            result = await tool.execute(
                {
                    "error_description": "test error",
                    "file_path": str(file_path),
                    "run_linter": True,
                }
            )
        assert result.success
        assert "❌ ruff (exit code 1)" in result.data
        assert "F841" in result.data

    async def test_security_error_on_path_resolution(self, tmp_path: Path) -> None:
        """路径解析抛出 SecurityError 时返回错误提示。"""
        tool = DiagnoseTool(workspace_root=str(tmp_path))

        with patch(
            "codepilot.tools.diagnose.resolve_workspace_path",
            side_effect=__import__(
                "codepilot.exceptions", fromlist=["SecurityError"]
            ).SecurityError("path escapes workspace"),
        ):
            result = await tool.execute(
                {
                    "error_description": "test error",
                    "file_path": "../escape.py",
                    "run_linter": False,
                }
            )
        assert result.success
        assert "❌ 路径校验失败" in result.data
