"""Shell 命令执行工具 ShellExecTool。

在工作区根目录执行 shell 命令，支持超时和输出截断，禁止交互式命令。
I/O 异常包装为 ToolError/ShellError，由 execute 捕获并转为错误字符串。
"""

from __future__ import annotations

import asyncio
import contextlib
import os
import re
import signal
import time
from typing import Any

import structlog
from codepilot_foundation.exceptions import ShellError, ShellTimeoutError
from codepilot_foundation.protocols._audit import AuditLoggerProtocol
from pydantic import BaseModel, Field

from codepilot_security.command_filter import (
    _INTERACTIVE_COMMANDS as _FORBIDDEN_INTERACTIVE,
)
from codepilot_security.command_filter import (
    _redact_command_for_log,
)
from codepilot_security.output_filter import sanitize_error_response
from codepilot_tools.registry import (
    DEFAULT_APPROVAL_OPS,
    ApprovalProtocol,
    BaseTool,
    SandboxProtocol,
    ToolPolicy,
    ToolResult,
)

logger = structlog.get_logger(__name__)

# 输出截断：最大行数
_MAX_OUTPUT_LINES = 200
# 输出截断：每行最大字符数
_MAX_LINE_LENGTH = 2000
# 输出截断：最大总字节数
_MAX_OUTPUT_BYTES = 1 * 1024 * 1024  # 1MB
# 命令输入最大长度
_MAX_COMMAND_LENGTH = 10000


class ShellExecParams(BaseModel):
    """shell_exec 工具参数模型。"""

    command: str = Field(description="要执行的 shell 命令")
    timeout: int = Field(
        default=30, ge=1, le=600, description="超时时间（秒），默认 30"
    )


class ShellExecTool(BaseTool):
    """执行 shell 命令，捕获 stdout/stderr。"""

    name = "shell_exec"
    params_model = ShellExecParams
    prompt_file = "shell_exec.md"
    readonly = False
    default_tool_policy = ToolPolicy.ALLOWED_WITH_PERMISSION
    description = (
        "在工作区根目录执行 shell 命令。默认超时 30 秒。"
        "输出截断到 200 行，每行最多 2000 字符。"
        "禁止交互式命令（vim/nano/less/more/top/htop/man）。"
        "操作前需审批确认。"
    )

    # ANSI 转义序列正则
    _ANSI_ESCAPE = re.compile(r"\x1b\[[0-9;]*[a-zA-Z]|\x1b\].*?\x07|\x1b\[.*?[a-zA-Z]")

    def __init__(
        self,
        workspace_root: str = ".",
        require_approval_for: list[str] | None = None,
        audit_logger: AuditLoggerProtocol | None = None,
    ) -> None:
        self.workspace_root = workspace_root
        self.require_approval_for = (
            require_approval_for
            if require_approval_for is not None
            else list(DEFAULT_APPROVAL_OPS)
        )
        self._audit_logger = audit_logger

    async def _execute(
        self,
        arguments: dict[str, Any],
        sandbox: SandboxProtocol | None = None,
        approval: ApprovalProtocol | None = None,
    ) -> ToolResult:
        command = arguments.get("command", "")
        timeout = arguments.get("timeout", 30)

        result = await self._validate_command(command, sandbox, approval)
        if result is not None:
            return result

        cwd = os.path.realpath(self.workspace_root)
        start_time = time.monotonic()
        try:
            preexec_fn = os.setsid if os.name != "nt" else None
            process = await asyncio.create_subprocess_shell(
                command,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                cwd=cwd,
                preexec_fn=preexec_fn,
            )
        except OSError as e:
            logger.exception("启动命令失败", command=_redact_command_for_log(command))
            shell_err = ShellError(f"启动命令失败: {sanitize_error_response(e)}")
            return ToolResult.fail(str(shell_err))

        try:
            stdout_bytes, stderr_bytes = await asyncio.wait_for(
                process.communicate(), timeout=timeout,
            )
        except TimeoutError:
            return await self._handle_timeout(process, command, start_time, timeout)

        return await self._build_result(
            command, process, stdout_bytes, stderr_bytes, start_time,
        )

    async def _validate_command(
        self, command: str,
        sandbox: SandboxProtocol | None,
        approval: ApprovalProtocol | None,
    ) -> ToolResult | None:
        if len(command) > _MAX_COMMAND_LENGTH:
            logger.warning("命令超长", length=len(command))
            return ToolResult.fail(
                f"command too long (max {_MAX_COMMAND_LENGTH} chars)",
            )

        first_token = command.strip().split()[0] if command.strip() else ""
        if first_token in _FORBIDDEN_INTERACTIVE:
            logger.warning(
                "拒绝交互式命令", command=_redact_command_for_log(command),
            )
            if self._audit_logger is not None:
                self._audit_logger.log_command_blocked(
                    command=command,
                    reason=f"interactive command '{first_token}' is not allowed",
                )
            return ToolResult.fail(
                f"interactive command '{first_token}' is not allowed",
            )

        if sandbox is not None:
            result = sandbox.validate_command(command)
            if not result.is_safe:
                logger.warning(
                    "命令校验失败", command=_redact_command_for_log(command),
                    reason=result.reason,
                )
                if self._audit_logger is not None:
                    self._audit_logger.log_command_blocked(
                        command=command, reason=result.reason,
                    )
                return ToolResult.fail(f"command validation failed: {result.reason}")

        if approval is not None and "shell_exec" in self.require_approval_for:
            approved = await approval.request_approval(
                "shell_exec", {"command": command},
            )
            if not approved:
                logger.info("命令执行被拒绝", command=_redact_command_for_log(command))
                if self._audit_logger is not None:
                    self._audit_logger.log_operation_rejected(
                        operation="shell_exec", command=command,
                    )
                return ToolResult.fail("command execution was not approved")

        return None

    async def _handle_timeout(
        self, process: Any, command: str, start_time: float, timeout: int,
    ) -> ToolResult:
        if os.name != "nt" and process.pid:
            with contextlib.suppress(ProcessLookupError, PermissionError):
                os.killpg(os.getpgid(process.pid), signal.SIGKILL)
        else:
            process.kill()
        await process.wait()
        duration_ms = int((time.monotonic() - start_time) * 1000)
        logger.warning(
            "命令超时", command=_redact_command_for_log(command),
            timeout=timeout,
        )
        shell_err = ShellTimeoutError(f"command timed out after {timeout}s")
        return ToolResult.fail(
            str(shell_err), command=sanitize_error_response(command),
            duration_ms=duration_ms,
        )

    async def _build_result(
        self, command: str, process: Any,
        stdout_bytes: bytes, stderr_bytes: bytes,
        start_time: float,
    ) -> ToolResult:
        duration_ms = int((time.monotonic() - start_time) * 1000)
        exit_code = process.returncode if process.returncode is not None else -1

        total_bytes = len(stdout_bytes) + len(stderr_bytes)
        if total_bytes > _MAX_OUTPUT_BYTES:
            stdout_bytes = stdout_bytes[:_MAX_OUTPUT_BYTES]
            remaining = _MAX_OUTPUT_BYTES - len(stdout_bytes)
            stderr_bytes = stderr_bytes[: max(0, remaining)]

        stdout_text = stdout_bytes.decode("utf-8", errors="replace")
        stderr_text = stderr_bytes.decode("utf-8", errors="replace")
        stdout_text = self._strip_ansi(stdout_text)
        stderr_text = self._strip_ansi(stderr_text)

        stdout_truncated, stdout_was_truncated = self._truncate_output(stdout_text)
        stderr_truncated, stderr_was_truncated = self._truncate_output(stderr_text)

        output_text = (
            f"Command: {command}\n"
            f"Exit code: {exit_code}\n"
            f"Duration: {duration_ms}ms\n"
            f"--- stdout ---\n{stdout_truncated}\n"
            f"--- stderr ---\n{stderr_truncated}"
        )
        if stdout_was_truncated or stderr_was_truncated:
            output_text += "\n[output truncated]"
        logger.info(
            "命令执行完成", command=_redact_command_for_log(command),
            exit_code=exit_code, duration_ms=duration_ms,
        )
        return ToolResult.ok(
            output_text, command=command,
            exit_code=exit_code, duration_ms=duration_ms,
        )

    def _strip_ansi(self, text: str) -> str:
        """移除 ANSI 转义序列，防止终端污染。"""
        return self._ANSI_ESCAPE.sub("", text)

    def _truncate_output(self, text: str) -> tuple[str, bool]:
        """截断输出：最多 200 行，每行最多 2000 字符。

        Returns:
            (截断后的文本, 是否发生了截断)
        """
        if not text:
            return "", False

        lines = text.split("\n")
        truncated = False

        # 行数截断
        if len(lines) > _MAX_OUTPUT_LINES:
            lines = lines[:_MAX_OUTPUT_LINES]
            truncated = True

        # 每行字符截断
        lines = [line[:_MAX_LINE_LENGTH] for line in lines]

        return "\n".join(lines), truncated


__all__ = ["ShellExecTool"]
