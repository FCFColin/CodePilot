"""文件写入工具 WriteFileTool。

写入文件（UTF-8），自动创建父目录，生成 diff 预览并请求审批。
I/O 异常包装为 ToolError，由 execute 捕获并转为错误字符串。
"""

from __future__ import annotations

import asyncio
import difflib
import os
from typing import Any

import structlog
from pydantic import BaseModel, Field

from codepilot_foundation.exceptions import ToolError
from codepilot_security.paths import resolve_workspace_path
from codepilot_tools.registry import (
    DEFAULT_APPROVAL_OPS,
    ApprovalProtocol,
    BaseTool,
    SandboxProtocol,
    ToolPolicy,
    ToolResult,
)
from codepilot_foundation.utils import atomic_write

logger = structlog.get_logger(__name__)

# 路径最大长度
_MAX_PATH_LENGTH = 1000


class WriteFileParams(BaseModel):
    """write_file 工具参数模型。"""

    path: str = Field(description="要写入的文件路径，相对于工作区根目录")
    content: str = Field(description="要写入的文件内容")


class WriteFileTool(BaseTool):
    """写入文件，支持创建/覆写，生成 diff 预览。"""

    name = "write_file"
    # 设计理由：file_write 是非幂等操作——重试可能覆盖其他进程在两次调用间写入的内容。
    # 标记为 idempotent=False 意味着超时后不会自动重试，需手动确认。
    idempotent = False
    params_model = WriteFileParams
    prompt_file = "write_file.md"
    readonly = False
    default_tool_policy = ToolPolicy.ALLOWED_WITH_PERMISSION
    description = (
        "写入文件内容（UTF-8 编码）。路径相对于工作区根目录。"
        "自动创建父目录。若文件已存在则覆写。操作前需审批确认。"
    )

    def __init__(
        self,
        workspace_root: str = ".",
        require_approval_for: list[str] | None = None,
    ) -> None:
        self.workspace_root = workspace_root
        self.require_approval_for = (
            require_approval_for
            if require_approval_for is not None
            else list(DEFAULT_APPROVAL_OPS)
        )

    async def _execute(
        self,
        arguments: dict[str, Any],
        sandbox: SandboxProtocol | None = None,
        approval: ApprovalProtocol | None = None,
    ) -> ToolResult:
        validated = self._validate_and_resolve_path(arguments, sandbox)
        if isinstance(validated, ToolResult):
            return validated
        path, content, abs_path = validated

        old_content = await asyncio.to_thread(self._read_existing_content, abs_path)

        approved = await self._request_approval(approval, path, content, old_content)
        if not approved:
            logger.info("文件写入被拒绝", path=path)
            return ToolResult.fail(f"file write to '{path}' was not approved")

        try:
            await asyncio.to_thread(self._write_file, abs_path, content)
        except ToolError as e:
            return ToolResult.fail(f"writing file: {e}")
        except OSError as e:
            logger.exception("写入文件 I/O 失败", path=path)
            return ToolResult.fail(f"writing file: {e}")

        line_count = content.count("\n") + (1 if content else 0)
        byte_count = len(content.encode("utf-8"))
        logger.info("文件写入成功", path=path, lines=line_count, bytes=byte_count)
        return ToolResult.ok(
            f"File written: {path} ({line_count} lines, {byte_count} bytes)",
            path=path,
        )

    def _read_existing_content(self, abs_path: str) -> str | None:
        if not os.path.isfile(abs_path):
            return None
        try:
            with open(abs_path, encoding="utf-8", errors="replace") as f:
                return f.read()
        except OSError as e:
            raise ToolError(f"读取已有文件失败: {e}") from e

    def _generate_diff(
        self, rel_path: str, old_content: str | None, new_content: str
    ) -> str:
        old_lines = (old_content or "").splitlines(keepends=True)
        new_lines = new_content.splitlines(keepends=True)
        diff = difflib.unified_diff(
            old_lines,
            new_lines,
            fromfile=f"{rel_path} (old)" if old_content is not None else "/dev/null",
            tofile=f"{rel_path} (new)",
            lineterm="",
        )
        return "".join(diff)

    def _write_file(self, abs_path: str, content: str) -> None:
        try:
            atomic_write(abs_path, content)
        except OSError as e:
            raise ToolError(f"写入文件失败: {e}") from e

    def _validate_and_resolve_path(
        self, arguments: dict[str, Any], sandbox: SandboxProtocol | None = None
    ) -> tuple[str, str, str] | ToolResult:
        path = arguments.get("path", "")
        content = arguments.get("content", "")
        if not path:
            return ToolResult.fail("path parameter is required")

        if len(path) > _MAX_PATH_LENGTH:
            logger.warning("路径超长", path_length=len(path))
            return ToolResult.fail(f"path too long (max {_MAX_PATH_LENGTH} chars)")

        if sandbox is not None:
            result = sandbox.validate_path(path, "write")
            if not result.is_safe:
                logger.warning("路径校验失败", path=path, reason=result.reason)
                return ToolResult.fail(f"path validation failed: {result.reason}")

        _allowed_dirs = getattr(sandbox, "allowed_dirs", None) if sandbox else None
        abs_path = str(
            resolve_workspace_path(
                path, self.workspace_root, allowed_dirs=_allowed_dirs
            )
        )
        return (path, content, abs_path)

    async def _request_approval(
        self,
        approval: ApprovalProtocol | None,
        path: str,
        content: str,
        old_content: str | None,
    ) -> bool:
        if approval is None or "file_write" not in self.require_approval_for:
            return True
        diff_text = self._generate_diff(path, old_content, content)
        approved = await approval.request_approval(
            "file_write",
            {"path": path, "content": content, "diff": diff_text},
        )
        return approved


__all__ = ["WriteFileTool"]
