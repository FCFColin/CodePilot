"""自动 Lint 检测 Hook。

在 TOOL_CALL_AFTER 事件中对 write_file/edit_file 写入的文件运行 lint：
- .py 文件：python -m ruff check --output-format=json
- .js/.ts 文件：npx eslint（若有 npx）
- .go 文件：gofmt（若有 gofmt）

发现 lint 错误时返回 should_retry=True，retry_message 包含行号和错误码。
所有异常静默处理，禁止传播。
"""

from __future__ import annotations

import asyncio
import json
import os
import shutil
import subprocess
import sys
from typing import Any

import structlog

from codepilot.hooks.registry import BaseHook, HookEvent, HookResult

logger = structlog.get_logger(__name__)

# 触发 lint 的工具名
_LINT_TOOL_NAMES: frozenset[str] = frozenset({"write_file", "edit_file"})

# Python 文件扩展名
_PY_EXTENSIONS: frozenset[str] = frozenset({".py"})
# JS/TS 文件扩展名
_JS_TS_EXTENSIONS: frozenset[str] = frozenset({".js", ".ts", ".jsx", ".tsx"})
# Go 文件扩展名
_GO_EXTENSIONS: frozenset[str] = frozenset({".go"})


class LintHook(BaseHook):
    """自动 lint 检测 Hook。"""

    def name(self) -> str:
        return "auto_lint"

    async def on_event(self, event: HookEvent, context: dict[str, Any]) -> HookResult:  # noqa: PLR0915
        """处理事件，对文件操作工具的结果运行 lint。"""
        if event != HookEvent.TOOL_CALL_AFTER:
            return HookResult(
                success=True,
                output="",
                should_retry=False,
                retry_message=None,
            )

        tool_name = context.get("tool_name", "")
        path = context.get("path")
        result = context.get("result", "")

        if tool_name not in _LINT_TOOL_NAMES:
            return HookResult(
                success=True,
                output="",
                should_retry=False,
                retry_message=None,
            )

        if path is None:
            return HookResult(
                success=True,
                output="",
                should_retry=False,
                retry_message=None,
            )

        if isinstance(result, str) and result.startswith("Error"):
            return HookResult(
                success=True,
                output="",
                should_retry=False,
                retry_message=None,
            )

        if not os.path.isfile(path):
            return HookResult(
                success=True,
                output="",
                should_retry=False,
                retry_message=None,
            )

        ext = os.path.splitext(path)[1].lower()
        try:
            if ext in _PY_EXTENSIONS:
                return await asyncio.to_thread(self._lint_python, path)
            if ext in _JS_TS_EXTENSIONS:
                return await asyncio.to_thread(self._lint_js_ts, path)
            if ext in _GO_EXTENSIONS:
                return await asyncio.to_thread(self._lint_go, path)
        except Exception as e:
            logger.warning(
                "LintHook 异常",
                path=path,
                error=str(e),
                tool_name=tool_name,
            )
            return HookResult(
                success=False,
                output="",
                should_retry=False,
                retry_message=None,
            )

        return HookResult(
            success=True,
            output="",
            should_retry=False,
            retry_message=None,
        )

    def _lint_python(self, path: str) -> HookResult:  # noqa: PLR0915
        """对 Python 文件运行 ruff check。"""
        try:
            proc = subprocess.run(
                [sys.executable, "-m", "ruff", "check", "--output-format=json", path],
                capture_output=True,
                text=True,
                check=False,
            )
        except (OSError, subprocess.SubprocessError) as e:
            logger.warning("ruff 调用失败", path=path, error=str(e))
            return HookResult(
                success=False,
                output="",
                should_retry=False,
                retry_message=None,
            )

        if proc.returncode != 0 and not proc.stdout.strip():
            logger.warning("ruff 不可用", path=path, stderr=proc.stderr.strip())
            return HookResult(
                success=False,
                output="",
                should_retry=False,
                retry_message=None,
            )

        try:
            lint_data = json.loads(proc.stdout) if proc.stdout.strip() else []
        except json.JSONDecodeError as e:
            logger.warning("ruff JSON 解析失败", path=path, error=str(e))
            return HookResult(
                success=False,
                output="",
                should_retry=False,
                retry_message=None,
            )

        if not lint_data:
            return HookResult(
                success=True,
                output="",
                should_retry=False,
                retry_message=None,
            )

        error_lines: list[str] = []
        for item in lint_data:
            line_no = item.get("location", {}).get("row", 0)
            message = item.get("message", "")
            code = item.get("code", "")
            error_lines.append(f"第{line_no}行：{message}（{code}）")

        retry_message = "以下 lint 错误需要修复：\n" + "\n".join(error_lines)
        logger.info(
            "LintHook 检测到 lint 错误", path=path, error_count=len(error_lines)
        )
        return HookResult(
            success=True,
            output="",
            should_retry=True,
            retry_message=retry_message,
        )

    def _lint_js_ts(self, path: str) -> HookResult:
        """对 JS/TS 文件运行 eslint（若有 npx）。"""
        npx_path = shutil.which("npx")
        if npx_path is None:
            return HookResult(
                success=True,
                output="",
                should_retry=False,
                retry_message=None,
            )
        try:
            proc = subprocess.run(
                [npx_path, "eslint", "--format=json", path],
                capture_output=True,
                text=True,
                check=False,
            )
        except (OSError, subprocess.SubprocessError) as e:
            logger.warning("eslint 调用失败", path=path, error=str(e))
            return HookResult(
                success=False,
                output="",
                should_retry=False,
                retry_message=None,
            )

        try:
            lint_data = json.loads(proc.stdout) if proc.stdout.strip() else []
        except json.JSONDecodeError:
            return HookResult(
                success=True,
                output="",
                should_retry=False,
                retry_message=None,
            )

        error_lines: list[str] = []
        for file_result in lint_data:
            for msg in file_result.get("messages", []):
                line_no = msg.get("line", 0)
                message = msg.get("message", "")
                rule_id = msg.get("ruleId", "unknown")
                error_lines.append(f"第{line_no}行：{message}（{rule_id}）")

        if not error_lines:
            return HookResult(
                success=True,
                output="",
                should_retry=False,
                retry_message=None,
            )

        retry_message = "以下 lint 错误需要修复：\n" + "\n".join(error_lines)
        return HookResult(
            success=True,
            output="",
            should_retry=True,
            retry_message=retry_message,
        )

    def _lint_go(self, path: str) -> HookResult:
        """对 Go 文件运行 gofmt（若有 gofmt）。"""
        gofmt_path = shutil.which("gofmt")
        if gofmt_path is None:
            return HookResult(
                success=True,
                output="",
                should_retry=False,
                retry_message=None,
            )
        try:
            proc = subprocess.run(
                [gofmt_path, "-l", path],
                capture_output=True,
                text=True,
                check=False,
            )
        except (OSError, subprocess.SubprocessError) as e:
            logger.warning("gofmt 调用失败", path=path, error=str(e))
            return HookResult(
                success=False,
                output="",
                should_retry=False,
                retry_message=None,
            )

        if proc.stdout.strip():
            retry_message = "以下 lint 错误需要修复：\n第1行：gofmt 格式不规范（gofmt）"
            return HookResult(
                success=True,
                output="",
                should_retry=True,
                retry_message=retry_message,
            )

        return HookResult(
            success=True,
            output="",
            should_retry=False,
            retry_message=None,
        )


__all__ = ["LintHook"]
