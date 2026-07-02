"""LintHook 单元测试。

覆盖：on_event 的早期返回逻辑、扩展名分析、lint 执行（mock 子进程）。
"""

from __future__ import annotations

from pathlib import Path
from unittest.mock import patch

import pytest

from codepilot.hooks.lint import LintHook
from codepilot.hooks.registry import HookEvent


class TestLintHook:
    """LintHook 核心逻辑。"""

    async def test_wrong_event_returns_success(self) -> None:
        hook = LintHook()
        result = await hook.on_event(HookEvent.TURN_END, {})
        assert result["success"]
        assert result["output"] == ""

    async def test_non_lint_tool_skips(self) -> None:
        hook = LintHook()
        result = await hook.on_event(
            HookEvent.TOOL_CALL_AFTER,
            {"tool_name": "read_file", "path": "/f.py", "result": "ok"},
        )
        assert result["success"]

    async def test_no_path_skips(self) -> None:
        hook = LintHook()
        result = await hook.on_event(
            HookEvent.TOOL_CALL_AFTER,
            {"tool_name": "write_file", "path": None, "result": "ok"},
        )
        assert result["success"]

    async def test_error_result_skips(self) -> None:
        hook = LintHook()
        result = await hook.on_event(
            HookEvent.TOOL_CALL_AFTER,
            {"tool_name": "write_file", "path": "/f.py", "result": "Error: fail"},
        )
        assert result["success"]

    async def test_file_not_found_skips(self) -> None:
        hook = LintHook()
        result = await hook.on_event(
            HookEvent.TOOL_CALL_AFTER,
            {"tool_name": "edit_file", "path": "/nonexistent.py", "result": "ok"},
        )
        assert result["success"]

    async def test_python_lint_runs(self, tmp_path: Path) -> None:
        pyfile = tmp_path / "test.py"
        pyfile.write_text("x=1\n")
        hook = LintHook()
        with patch.object(hook, "_lint_python", return_value={"success": True, "output": "", "should_retry": False, "retry_message": None}) as mock:
            result = await hook.on_event(
                HookEvent.TOOL_CALL_AFTER,
                {"tool_name": "write_file", "path": str(pyfile), "result": "ok"},
            )
            mock.assert_called_once_with(str(pyfile))

    async def test_js_ts_lint_runs(self, tmp_path: Path) -> None:
        jsfile = tmp_path / "test.js"
        jsfile.write_text("const x = 1;\n")
        hook = LintHook()
        with patch.object(hook, "_lint_js_ts", return_value={"success": True, "output": "", "should_retry": False, "retry_message": None}) as mock:
            result = await hook.on_event(
                HookEvent.TOOL_CALL_AFTER,
                {"tool_name": "write_file", "path": str(jsfile), "result": "ok"},
            )
            mock.assert_called_once_with(str(jsfile))

    async def test_go_lint_runs(self, tmp_path: Path) -> None:
        gofile = tmp_path / "test.go"
        gofile.write_text("package main\n")
        hook = LintHook()
        with patch.object(hook, "_lint_go", return_value={"success": True, "output": "", "should_retry": False, "retry_message": None}) as mock:
            result = await hook.on_event(
                HookEvent.TOOL_CALL_AFTER,
                {"tool_name": "edit_file", "path": str(gofile), "result": "ok"},
            )
            mock.assert_called_once_with(str(gofile))

    async def test_unknown_extension_no_lint(self, tmp_path: Path) -> None:
        unknown = tmp_path / "test.md"
        unknown.write_text("# readme\n")
        hook = LintHook()
        result = await hook.on_event(
            HookEvent.TOOL_CALL_AFTER,
            {"tool_name": "write_file", "path": str(unknown), "result": "ok"},
        )
        assert result["success"]

    def test_name(self) -> None:
        hook = LintHook()
        assert hook.name() == "auto_lint"