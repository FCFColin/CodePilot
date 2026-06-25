"""hooks/builtin.py 扩展测试。

覆盖 LintHook 的 Python/JS/TS/Go lint 执行路径（mock subprocess.run）、
异常隔离（on_event 外层 try/except）、subprocess 超时、
GitCommitHook 提交消息格式/无变更/异常场景。

使用 monkeypatch.setattr 模拟 subprocess.run 与 shutil.which，
避免依赖真实 ruff/eslint/gofmt 环境。
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest
import structlog

from codepilot.git.manager import GitManager
from codepilot.hooks.builtin import GitCommitHook, LintHook
from codepilot.hooks.registry import HookEvent

# ============================================================================
# 辅助类
# ============================================================================


class _FakeCompletedProcess:
    """模拟 subprocess.CompletedProcess[str]。"""

    def __init__(
        self,
        returncode: int = 0,
        stdout: str = "",
        stderr: str = "",
    ) -> None:
        self.returncode = returncode
        self.stdout = stdout
        self.stderr = stderr


# ============================================================================
# LintHook Python lint 执行测试
# ============================================================================


class TestLintHookPythonExecution:
    """LintHook Python lint 执行测试：mock subprocess.run 模拟 ruff 输出。"""

    async def test_lint_python_detects_errors(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """ruff 返回非零退出码且 stdout 含错误 JSON 时触发重试。"""
        py_file = tmp_path / "bad.py"
        py_file.write_text("import os\n", encoding="utf-8")

        ruff_output = [
            {
                "filename": str(py_file),
                "message": "Unused import `os`",
                "code": "F401",
                "location": {"row": 1, "column": 8},
            }
        ]
        fake_proc = _FakeCompletedProcess(
            returncode=1,
            stdout=json.dumps(ruff_output),
            stderr="",
        )
        monkeypatch.setattr(
            "codepilot.hooks.builtin.subprocess.run",
            lambda *a, **k: fake_proc,
        )

        hook = LintHook()
        context: dict[str, Any] = {
            "tool_name": "write_file",
            "path": str(py_file),
            "result": "File written",
        }
        result = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)

        assert result["success"] is True
        assert result["should_retry"] is True
        assert result["retry_message"] is not None
        assert "第1行" in result["retry_message"]
        assert "F401" in result["retry_message"]
        assert "Unused import" in result["retry_message"]

    async def test_lint_python_clean_file(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """ruff 返回零退出码且 stdout 为空列表时无重试。"""
        py_file = tmp_path / "clean.py"
        py_file.write_text("x = 1\n", encoding="utf-8")

        fake_proc = _FakeCompletedProcess(
            returncode=0,
            stdout="[]",
            stderr="",
        )
        monkeypatch.setattr(
            "codepilot.hooks.builtin.subprocess.run",
            lambda *a, **k: fake_proc,
        )

        hook = LintHook()
        context: dict[str, Any] = {
            "tool_name": "write_file",
            "path": str(py_file),
            "result": "File written",
        }
        result = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)

        assert result["success"] is True
        assert result["should_retry"] is False
        assert result["retry_message"] is None

    async def test_lint_python_command_not_found(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """subprocess.run 抛 FileNotFoundError 时返回 success=False。"""
        py_file = tmp_path / "sample.py"
        py_file.write_text("x = 1\n", encoding="utf-8")

        def raise_filenotfound(*a: Any, **k: Any) -> Any:
            raise FileNotFoundError("python not found")

        monkeypatch.setattr(
            "codepilot.hooks.builtin.subprocess.run", raise_filenotfound
        )

        hook = LintHook()
        context: dict[str, Any] = {
            "tool_name": "write_file",
            "path": str(py_file),
            "result": "File written",
        }
        result = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)

        assert result["success"] is False
        assert result["should_retry"] is False

    async def test_lint_python_multiple_errors(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """ruff 返回多个错误时 retry_message 包含所有错误行号。"""
        py_file = tmp_path / "multi.py"
        py_file.write_text("import os\nimport sys\n", encoding="utf-8")

        ruff_output = [
            {
                "filename": str(py_file),
                "message": "Unused import `os`",
                "code": "F401",
                "location": {"row": 1, "column": 8},
            },
            {
                "filename": str(py_file),
                "message": "Unused import `sys`",
                "code": "F401",
                "location": {"row": 2, "column": 8},
            },
        ]
        fake_proc = _FakeCompletedProcess(
            returncode=1,
            stdout=json.dumps(ruff_output),
            stderr="",
        )
        monkeypatch.setattr(
            "codepilot.hooks.builtin.subprocess.run",
            lambda *a, **k: fake_proc,
        )

        hook = LintHook()
        context: dict[str, Any] = {
            "tool_name": "write_file",
            "path": str(py_file),
            "result": "File written",
        }
        result = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)

        assert result["should_retry"] is True
        assert "第1行" in result["retry_message"]
        assert "第2行" in result["retry_message"]
        assert "F401" in result["retry_message"]

    async def test_lint_python_empty_stdout_zero_exit(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """ruff 返回零退出码且 stdout 为空字符串时视为无错误。"""
        py_file = tmp_path / "empty.py"
        py_file.write_text("x = 1\n", encoding="utf-8")

        fake_proc = _FakeCompletedProcess(
            returncode=0,
            stdout="",
            stderr="",
        )
        monkeypatch.setattr(
            "codepilot.hooks.builtin.subprocess.run",
            lambda *a, **k: fake_proc,
        )

        hook = LintHook()
        context: dict[str, Any] = {
            "tool_name": "write_file",
            "path": str(py_file),
            "result": "File written",
        }
        result = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)

        assert result["success"] is True
        assert result["should_retry"] is False

    async def test_lint_python_subprocess_timeout(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """subprocess.run 抛 TimeoutExpired 时返回 success=False。"""
        py_file = tmp_path / "timeout.py"
        py_file.write_text("x = 1\n", encoding="utf-8")

        def raise_timeout(*a: Any, **k: Any) -> Any:
            raise subprocess.TimeoutExpired(cmd="ruff", timeout=30)

        monkeypatch.setattr("codepilot.hooks.builtin.subprocess.run", raise_timeout)

        hook = LintHook()
        context: dict[str, Any] = {
            "tool_name": "write_file",
            "path": str(py_file),
            "result": "File written",
        }
        result = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)

        assert result["success"] is False
        assert result["should_retry"] is False

    async def test_lint_python_oserror(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """subprocess.run 抛 OSError 时返回 success=False。"""
        py_file = tmp_path / "oserr.py"
        py_file.write_text("x = 1\n", encoding="utf-8")

        def raise_oserror(*a: Any, **k: Any) -> Any:
            raise OSError("subprocess failed")

        monkeypatch.setattr("codepilot.hooks.builtin.subprocess.run", raise_oserror)

        hook = LintHook()
        context: dict[str, Any] = {
            "tool_name": "write_file",
            "path": str(py_file),
            "result": "File written",
        }
        result = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)

        assert result["success"] is False
        assert result["should_retry"] is False

    async def test_lint_python_edit_file_tool(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """edit_file 工具触发的 Python lint 正常执行。"""
        py_file = tmp_path / "edited.py"
        py_file.write_text("x = 1\n", encoding="utf-8")

        fake_proc = _FakeCompletedProcess(
            returncode=0,
            stdout="[]",
            stderr="",
        )
        monkeypatch.setattr(
            "codepilot.hooks.builtin.subprocess.run",
            lambda *a, **k: fake_proc,
        )

        hook = LintHook()
        context: dict[str, Any] = {
            "tool_name": "edit_file",
            "path": str(py_file),
            "result": "File edited",
        }
        result = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)

        assert result["success"] is True
        assert result["should_retry"] is False


# ============================================================================
# LintHook JS/TS lint 执行测试
# ============================================================================


class TestLintHookJsTsExecution:
    """LintHook JS/TS lint 执行测试：mock shutil.which 与 subprocess.run。"""

    async def test_lint_js_detects_errors(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """eslint 返回错误 JSON 时触发重试。"""
        js_file = tmp_path / "app.js"
        js_file.write_text("var x = 1\n", encoding="utf-8")

        monkeypatch.setattr(
            "codepilot.hooks.builtin.shutil.which",
            lambda name: "/usr/bin/npx" if name == "npx" else None,
        )

        eslint_output = [
            {
                "filePath": str(js_file),
                "messages": [
                    {
                        "line": 1,
                        "message": "'var' is not defined",
                        "ruleId": "no-undef",
                    }
                ],
            }
        ]
        fake_proc = _FakeCompletedProcess(
            returncode=1,
            stdout=json.dumps(eslint_output),
            stderr="",
        )
        monkeypatch.setattr(
            "codepilot.hooks.builtin.subprocess.run",
            lambda *a, **k: fake_proc,
        )

        hook = LintHook()
        context: dict[str, Any] = {
            "tool_name": "write_file",
            "path": str(js_file),
            "result": "File written",
        }
        result = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)

        assert result["success"] is True
        assert result["should_retry"] is True
        assert "第1行" in result["retry_message"]
        assert "no-undef" in result["retry_message"]

    async def test_lint_js_clean_file(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """eslint 返回空 messages 时无重试。"""
        js_file = tmp_path / "clean.js"
        js_file.write_text("const x = 1\n", encoding="utf-8")

        monkeypatch.setattr(
            "codepilot.hooks.builtin.shutil.which",
            lambda name: "/usr/bin/npx" if name == "npx" else None,
        )

        eslint_output = [{"filePath": str(js_file), "messages": []}]
        fake_proc = _FakeCompletedProcess(
            returncode=0,
            stdout=json.dumps(eslint_output),
            stderr="",
        )
        monkeypatch.setattr(
            "codepilot.hooks.builtin.subprocess.run",
            lambda *a, **k: fake_proc,
        )

        hook = LintHook()
        context: dict[str, Any] = {
            "tool_name": "write_file",
            "path": str(js_file),
            "result": "File written",
        }
        result = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)

        assert result["success"] is True
        assert result["should_retry"] is False

    async def test_lint_js_json_parse_failure(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """eslint 输出非 JSON 时跳过返回 success=True。"""
        js_file = tmp_path / "parse_fail.js"
        js_file.write_text("var x = 1\n", encoding="utf-8")

        monkeypatch.setattr(
            "codepilot.hooks.builtin.shutil.which",
            lambda name: "/usr/bin/npx" if name == "npx" else None,
        )

        fake_proc = _FakeCompletedProcess(
            returncode=1,
            stdout="not valid json {{{",
            stderr="",
        )
        monkeypatch.setattr(
            "codepilot.hooks.builtin.subprocess.run",
            lambda *a, **k: fake_proc,
        )

        hook = LintHook()
        context: dict[str, Any] = {
            "tool_name": "write_file",
            "path": str(js_file),
            "result": "File written",
        }
        result = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)

        assert result["success"] is True
        assert result["should_retry"] is False

    async def test_lint_js_subprocess_error(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """eslint 调用抛 OSError 时返回 success=False。"""
        js_file = tmp_path / "err.js"
        js_file.write_text("var x = 1\n", encoding="utf-8")

        monkeypatch.setattr(
            "codepilot.hooks.builtin.shutil.which",
            lambda name: "/usr/bin/npx" if name == "npx" else None,
        )

        def raise_oserror(*a: Any, **k: Any) -> Any:
            raise OSError("npx failed")

        monkeypatch.setattr("codepilot.hooks.builtin.subprocess.run", raise_oserror)

        hook = LintHook()
        context: dict[str, Any] = {
            "tool_name": "write_file",
            "path": str(js_file),
            "result": "File written",
        }
        result = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)

        assert result["success"] is False
        assert result["should_retry"] is False

    async def test_lint_js_multiple_files_errors(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """eslint 返回多个文件的错误时 retry_message 包含所有错误。"""
        js_file = tmp_path / "multi.js"
        js_file.write_text("var x = 1\n", encoding="utf-8")

        monkeypatch.setattr(
            "codepilot.hooks.builtin.shutil.which",
            lambda name: "/usr/bin/npx" if name == "npx" else None,
        )

        eslint_output = [
            {
                "filePath": str(js_file),
                "messages": [
                    {
                        "line": 1,
                        "message": "Error 1",
                        "ruleId": "rule1",
                    },
                    {
                        "line": 2,
                        "message": "Error 2",
                        "ruleId": "rule2",
                    },
                ],
            }
        ]
        fake_proc = _FakeCompletedProcess(
            returncode=1,
            stdout=json.dumps(eslint_output),
            stderr="",
        )
        monkeypatch.setattr(
            "codepilot.hooks.builtin.subprocess.run",
            lambda *a, **k: fake_proc,
        )

        hook = LintHook()
        context: dict[str, Any] = {
            "tool_name": "write_file",
            "path": str(js_file),
            "result": "File written",
        }
        result = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)

        assert result["should_retry"] is True
        assert "第1行" in result["retry_message"]
        assert "第2行" in result["retry_message"]
        assert "rule1" in result["retry_message"]
        assert "rule2" in result["retry_message"]

    async def test_lint_ts_file(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """TypeScript 文件 (.ts) 走 eslint 路径。"""
        ts_file = tmp_path / "mod.ts"
        ts_file.write_text("let x: number = 1\n", encoding="utf-8")

        monkeypatch.setattr(
            "codepilot.hooks.builtin.shutil.which",
            lambda name: "/usr/bin/npx" if name == "npx" else None,
        )

        eslint_output = [
            {
                "filePath": str(ts_file),
                "messages": [
                    {
                        "line": 1,
                        "message": "Unexpected let",
                        "ruleId": "no-let",
                    }
                ],
            }
        ]
        fake_proc = _FakeCompletedProcess(
            returncode=1,
            stdout=json.dumps(eslint_output),
            stderr="",
        )
        monkeypatch.setattr(
            "codepilot.hooks.builtin.subprocess.run",
            lambda *a, **k: fake_proc,
        )

        hook = LintHook()
        context: dict[str, Any] = {
            "tool_name": "edit_file",
            "path": str(ts_file),
            "result": "File edited",
        }
        result = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)

        assert result["should_retry"] is True
        assert "no-let" in result["retry_message"]

    async def test_lint_jsx_file(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """JSX 文件 (.jsx) 走 eslint 路径。"""
        jsx_file = tmp_path / "component.jsx"
        jsx_file.write_text("const x = 1\n", encoding="utf-8")

        monkeypatch.setattr(
            "codepilot.hooks.builtin.shutil.which",
            lambda name: "/usr/bin/npx" if name == "npx" else None,
        )

        fake_proc = _FakeCompletedProcess(
            returncode=0,
            stdout="[]",
            stderr="",
        )
        monkeypatch.setattr(
            "codepilot.hooks.builtin.subprocess.run",
            lambda *a, **k: fake_proc,
        )

        hook = LintHook()
        context: dict[str, Any] = {
            "tool_name": "write_file",
            "path": str(jsx_file),
            "result": "File written",
        }
        result = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)

        assert result["success"] is True
        assert result["should_retry"] is False

    async def test_lint_js_empty_stdout(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """eslint stdout 为空时视为无错误。"""
        js_file = tmp_path / "empty.js"
        js_file.write_text("var x = 1\n", encoding="utf-8")

        monkeypatch.setattr(
            "codepilot.hooks.builtin.shutil.which",
            lambda name: "/usr/bin/npx" if name == "npx" else None,
        )

        fake_proc = _FakeCompletedProcess(
            returncode=0,
            stdout="",
            stderr="",
        )
        monkeypatch.setattr(
            "codepilot.hooks.builtin.subprocess.run",
            lambda *a, **k: fake_proc,
        )

        hook = LintHook()
        context: dict[str, Any] = {
            "tool_name": "write_file",
            "path": str(js_file),
            "result": "File written",
        }
        result = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)

        assert result["success"] is True
        assert result["should_retry"] is False


# ============================================================================
# LintHook Go lint 执行测试
# ============================================================================


class TestLintHookGoExecution:
    """LintHook Go lint 执行测试：mock shutil.which 与 subprocess.run。"""

    async def test_lint_go_detects_format_issues(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """gofmt -l 输出文件名时触发重试。"""
        go_file = tmp_path / "main.go"
        go_file.write_text("package main\n", encoding="utf-8")

        monkeypatch.setattr(
            "codepilot.hooks.builtin.shutil.which",
            lambda name: "/usr/bin/gofmt" if name == "gofmt" else None,
        )

        fake_proc = _FakeCompletedProcess(
            returncode=0,
            stdout=str(go_file) + "\n",
            stderr="",
        )
        monkeypatch.setattr(
            "codepilot.hooks.builtin.subprocess.run",
            lambda *a, **k: fake_proc,
        )

        hook = LintHook()
        context: dict[str, Any] = {
            "tool_name": "write_file",
            "path": str(go_file),
            "result": "File written",
        }
        result = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)

        assert result["success"] is True
        assert result["should_retry"] is True
        assert "gofmt" in result["retry_message"]

    async def test_lint_go_clean_file(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """gofmt -l 输出为空时无重试。"""
        go_file = tmp_path / "clean.go"
        go_file.write_text("package main\n", encoding="utf-8")

        monkeypatch.setattr(
            "codepilot.hooks.builtin.shutil.which",
            lambda name: "/usr/bin/gofmt" if name == "gofmt" else None,
        )

        fake_proc = _FakeCompletedProcess(
            returncode=0,
            stdout="",
            stderr="",
        )
        monkeypatch.setattr(
            "codepilot.hooks.builtin.subprocess.run",
            lambda *a, **k: fake_proc,
        )

        hook = LintHook()
        context: dict[str, Any] = {
            "tool_name": "write_file",
            "path": str(go_file),
            "result": "File written",
        }
        result = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)

        assert result["success"] is True
        assert result["should_retry"] is False

    async def test_lint_go_subprocess_error(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """gofmt 调用抛 OSError 时返回 success=False。"""
        go_file = tmp_path / "err.go"
        go_file.write_text("package main\n", encoding="utf-8")

        monkeypatch.setattr(
            "codepilot.hooks.builtin.shutil.which",
            lambda name: "/usr/bin/gofmt" if name == "gofmt" else None,
        )

        def raise_oserror(*a: Any, **k: Any) -> Any:
            raise OSError("gofmt failed")

        monkeypatch.setattr("codepilot.hooks.builtin.subprocess.run", raise_oserror)

        hook = LintHook()
        context: dict[str, Any] = {
            "tool_name": "write_file",
            "path": str(go_file),
            "result": "File written",
        }
        result = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)

        assert result["success"] is False
        assert result["should_retry"] is False

    async def test_lint_go_stdout_whitespace_only(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """gofmt -l 输出仅空白时视为无格式问题。"""
        go_file = tmp_path / "ws.go"
        go_file.write_text("package main\n", encoding="utf-8")

        monkeypatch.setattr(
            "codepilot.hooks.builtin.shutil.which",
            lambda name: "/usr/bin/gofmt" if name == "gofmt" else None,
        )

        fake_proc = _FakeCompletedProcess(
            returncode=0,
            stdout="   \n  \n",
            stderr="",
        )
        monkeypatch.setattr(
            "codepilot.hooks.builtin.subprocess.run",
            lambda *a, **k: fake_proc,
        )

        hook = LintHook()
        context: dict[str, Any] = {
            "tool_name": "write_file",
            "path": str(go_file),
            "result": "File written",
        }
        result = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)

        assert result["success"] is True
        assert result["should_retry"] is False


# ============================================================================
# LintHook 异常隔离测试
# ============================================================================


class TestLintHookExceptionIsolation:
    """LintHook 异常隔离测试：on_event 外层 try/except 捕获未预期异常。"""

    async def test_on_event_unexpected_exception_isolated(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """_lint_python 内部抛出未预期异常时被 on_event 捕获，返回 success=False。"""
        py_file = tmp_path / "x.py"
        py_file.write_text("x = 1\n", encoding="utf-8")

        # ruff 返回 JSON 字典而非列表，导致 for item in lint_data 抛 AttributeError
        # （字符串没有 .get 方法），该异常不被 _lint_python 内部 try/except 捕获，
        # 由 on_event 的外层 try/except 捕获。
        fake_proc = _FakeCompletedProcess(
            returncode=0,
            stdout='{"unexpected": "dict instead of list"}',
            stderr="",
        )
        monkeypatch.setattr(
            "codepilot.hooks.builtin.subprocess.run",
            lambda *a, **k: fake_proc,
        )

        hook = LintHook()
        context: dict[str, Any] = {
            "tool_name": "write_file",
            "path": str(py_file),
            "result": "File written",
        }
        with structlog.testing.capture_logs() as cap_logs:
            result = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)

        assert result["success"] is False
        assert result["should_retry"] is False
        # 应有 warning 级别日志
        warnings = [e for e in cap_logs if e["log_level"] == "warning"]
        assert len(warnings) >= 1

    async def test_on_event_js_exception_isolated(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """_lint_js_ts 内部抛出未预期异常时被 on_event 捕获。"""
        js_file = tmp_path / "x.js"
        js_file.write_text("var x = 1\n", encoding="utf-8")

        monkeypatch.setattr(
            "codepilot.hooks.builtin.shutil.which",
            lambda name: "/usr/bin/npx" if name == "npx" else None,
        )

        # eslint 返回 JSON 字典而非列表，导致 for file_result in lint_data 抛异常
        fake_proc = _FakeCompletedProcess(
            returncode=0,
            stdout='{"unexpected": "dict"}',
            stderr="",
        )
        monkeypatch.setattr(
            "codepilot.hooks.builtin.subprocess.run",
            lambda *a, **k: fake_proc,
        )

        hook = LintHook()
        context: dict[str, Any] = {
            "tool_name": "write_file",
            "path": str(js_file),
            "result": "File written",
        }
        result = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)

        # JSON 解析成功（字典也是有效 JSON），但遍历字典 keys 时
        # .get("messages", []) 对字符串抛 AttributeError，被外层捕获
        assert result["success"] is False
        assert result["should_retry"] is False


# ============================================================================
# GitCommitHook 测试
# ============================================================================


class TestGitCommitHookExtended:
    """GitCommitHook 扩展测试：提交消息格式/无变更/异常/工具类型。"""

    async def test_commit_message_format_write_file(self, tmp_path: Path) -> None:
        """GitCommitHook 使用 'auto commit by hook: {tool_name} {path}' 消息格式。"""
        file_path = tmp_path / "msg_test.py"
        file_path.write_text("x = 1\n", encoding="utf-8")

        mock_git = MagicMock(spec=GitManager)
        mock_git.auto_commit = AsyncMock(return_value="abc12345")

        hook = GitCommitHook(mock_git)
        context: dict[str, Any] = {
            "tool_name": "write_file",
            "path": str(file_path),
            "result": "File written",
        }
        result = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)

        assert result["success"] is True
        assert result["output"] == "abc12345"
        # 验证提交消息格式
        mock_git.auto_commit.assert_called_once()
        call_args = mock_git.auto_commit.call_args
        message = call_args[0][0]  # 第一个位置参数
        assert message == f"auto commit by hook: write_file {file_path}"

    async def test_commit_message_format_edit_file(self, tmp_path: Path) -> None:
        """edit_file 工具的提交消息包含 edit_file 和路径。"""
        file_path = tmp_path / "edit_msg.py"
        file_path.write_text("x = 1\n", encoding="utf-8")

        mock_git = MagicMock(spec=GitManager)
        mock_git.auto_commit = AsyncMock(return_value="def67890")

        hook = GitCommitHook(mock_git)
        context: dict[str, Any] = {
            "tool_name": "edit_file",
            "path": str(file_path),
            "result": "File edited",
        }
        result = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)

        assert result["success"] is True
        assert result["output"] == "def67890"
        call_args = mock_git.auto_commit.call_args
        message = call_args[0][0]
        assert message == f"auto commit by hook: edit_file {file_path}"
        # 验证传入的路径列表
        paths_arg = call_args[0][1]
        assert paths_arg == [file_path]

    async def test_no_changes_to_commit(self, tmp_path: Path) -> None:
        """auto_commit 返回 None（无变更）时 success=False。"""
        file_path = tmp_path / "nochange.py"
        file_path.write_text("x = 1\n", encoding="utf-8")

        mock_git = MagicMock(spec=GitManager)
        mock_git.auto_commit = AsyncMock(return_value=None)

        hook = GitCommitHook(mock_git)
        context: dict[str, Any] = {
            "tool_name": "write_file",
            "path": str(file_path),
            "result": "File written",
        }
        result = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)

        assert result["success"] is False
        assert result["should_retry"] is False
        assert result["output"] == ""

    async def test_auto_commit_exception_silent(self, tmp_path: Path) -> None:
        """auto_commit 抛异常时 GitCommitHook 静默处理，返回 success=False。"""
        file_path = tmp_path / "exc.py"
        file_path.write_text("x = 1\n", encoding="utf-8")

        mock_git = MagicMock(spec=GitManager)
        mock_git.auto_commit = AsyncMock(side_effect=RuntimeError("git error"))

        hook = GitCommitHook(mock_git)
        context: dict[str, Any] = {
            "tool_name": "write_file",
            "path": str(file_path),
            "result": "File written",
        }
        with structlog.testing.capture_logs() as cap_logs:
            result = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)

        assert result["success"] is False
        assert result["should_retry"] is False
        # 应有 warning 日志
        warnings = [e for e in cap_logs if e["log_level"] == "warning"]
        assert len(warnings) >= 1

    async def test_auto_commit_timeout_exception(self, tmp_path: Path) -> None:
        """auto_commit 抛 TimeoutError 时静默处理。"""
        file_path = tmp_path / "timeout.py"
        file_path.write_text("x = 1\n", encoding="utf-8")

        mock_git = MagicMock(spec=GitManager)
        mock_git.auto_commit = AsyncMock(side_effect=TimeoutError("git timeout"))

        hook = GitCommitHook(mock_git)
        context: dict[str, Any] = {
            "tool_name": "write_file",
            "path": str(file_path),
            "result": "File written",
        }
        result = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)

        assert result["success"] is False
        assert result["should_retry"] is False

    async def test_non_git_directory_graceful_degradation(self, tmp_path: Path) -> None:
        """非 git 目录中 GitCommitHook 优雅降级（返回 success=False）。"""
        file_path = tmp_path / "nogit.py"
        file_path.write_text("x = 1\n", encoding="utf-8")

        # tmp_path 不是 git 仓库，GitManager(tmp_path) 的 repo 为 None
        hook = GitCommitHook(GitManager(tmp_path))
        context: dict[str, Any] = {
            "tool_name": "write_file",
            "path": str(file_path),
            "result": "File written",
        }
        result = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)

        assert result["success"] is False
        assert result["should_retry"] is False

    async def test_commit_hash_returned_on_success(self, tmp_path: Path) -> None:
        """成功提交时 output 字段为 commit hash。"""
        file_path = tmp_path / "hash.py"
        file_path.write_text("x = 1\n", encoding="utf-8")

        mock_git = MagicMock(spec=GitManager)
        mock_git.auto_commit = AsyncMock(return_value="abcdef12")

        hook = GitCommitHook(mock_git)
        context: dict[str, Any] = {
            "tool_name": "write_file",
            "path": str(file_path),
            "result": "File written",
        }
        result = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)

        assert result["success"] is True
        assert result["output"] == "abcdef12"
        assert result["should_retry"] is False
        assert result["retry_message"] is None

    async def test_non_after_event_skipped(self, tmp_path: Path) -> None:
        """非 TOOL_CALL_AFTER 事件 GitCommitHook 直接返回 success=True。"""
        mock_git = MagicMock(spec=GitManager)
        hook = GitCommitHook(mock_git)
        for event in (
            HookEvent.TOOL_CALL_BEFORE,
            HookEvent.TURN_END,
            HookEvent.SESSION_START,
            HookEvent.SESSION_END,
            HookEvent.ERROR,
        ):
            result = await hook.on_event(event, {})
            assert result["success"] is True
            assert result["should_retry"] is False
        # auto_commit 不应被调用
        mock_git.auto_commit.assert_not_called()

    async def test_non_write_tool_skipped(self, tmp_path: Path) -> None:
        """非 write_file/edit_file 工具 GitCommitHook 跳过。"""
        mock_git = MagicMock(spec=GitManager)
        hook = GitCommitHook(mock_git)
        context: dict[str, Any] = {
            "tool_name": "read_file",
            "path": str(tmp_path / "x.py"),
            "result": "ok",
        }
        result = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)

        assert result["success"] is True
        assert result["should_retry"] is False
        mock_git.auto_commit.assert_not_called()

    async def test_error_result_skipped(self, tmp_path: Path) -> None:
        """工具结果以 Error 开头时 GitCommitHook 跳过提交。"""
        mock_git = MagicMock(spec=GitManager)
        hook = GitCommitHook(mock_git)
        context: dict[str, Any] = {
            "tool_name": "write_file",
            "path": str(tmp_path / "x.py"),
            "result": "Error: write failed",
        }
        result = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)

        assert result["success"] is True
        assert result["should_retry"] is False
        mock_git.auto_commit.assert_not_called()

    async def test_path_none_skipped(self, tmp_path: Path) -> None:
        """path 为 None 时 GitCommitHook 跳过。"""
        mock_git = MagicMock(spec=GitManager)
        hook = GitCommitHook(mock_git)
        context: dict[str, Any] = {
            "tool_name": "write_file",
            "path": None,
            "result": "ok",
        }
        result = await hook.on_event(HookEvent.TOOL_CALL_AFTER, context)

        assert result["success"] is True
        assert result["should_retry"] is False
        mock_git.auto_commit.assert_not_called()
