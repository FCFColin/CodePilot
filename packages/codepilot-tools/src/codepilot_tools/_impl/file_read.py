"""文件读取工具 ReadFileTool。

读取文件内容并带行号显示，自动跳过二进制文件，超过 100KB 截断。
I/O 异常包装为 ToolError，由 execute 捕获并转为错误字符串。
"""

from __future__ import annotations

import asyncio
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

logger = structlog.get_logger(__name__)

# 路径最大长度
_MAX_PATH_LENGTH = 1000
# 二进制检测：读取前 8KB 检查是否含 \x00
_BINARY_CHECK_SIZE = 8192
# 文件大小截断阈值：100KB
_MAX_FILE_SIZE = 100 * 1024


class ReadFileParams(BaseModel):
    """read_file 工具参数模型。"""

    path: str = Field(description="要读取的文件路径，相对于工作区根目录")


class ReadFileTool(BaseTool):
    """读取文件内容，带行号显示。"""

    name = "read_file"
    idempotent = True
    params_model = ReadFileParams
    prompt_file = "read_file.md"
    readonly = True
    default_tool_policy = ToolPolicy.ALLOWED_WITHOUT_PERMISSION
    description = (
        "读取指定文件的内容并带行号显示。路径相对于工作区根目录。"
        "自动跳过二进制文件。超过 100KB 的文件会被截断。"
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
        """执行文件读取。

        Args:
            arguments: 工具参数，必须包含 path。
            sandbox: 可选沙箱校验器。
            approval: 可选审批器（读取操作默认无需审批）。

        Returns:
            ToolResult，成功时 data 为带行号的文件内容；失败时 success 为 False。
        """
        path = arguments.get("path", "")

        # 路径长度限制
        if len(path) > _MAX_PATH_LENGTH:
            logger.warning("路径超长", path_length=len(path))
            return ToolResult.fail(f"path too long (max {_MAX_PATH_LENGTH} chars)")

        # sandbox 路径校验
        if sandbox is not None:
            result = sandbox.validate_path(path, "read")
            if not result.is_safe:
                logger.warning("路径校验失败", path=path, reason=result.reason)
                return ToolResult.fail(f"path validation failed: {result.reason}")

        # 解析绝对路径（H-02: 传入 allowed_dirs 与 sandbox 语义一致）
        _allowed_dirs = getattr(sandbox, "allowed_dirs", None) if sandbox else None
        abs_path = str(
            resolve_workspace_path(
                path, self.workspace_root, allowed_dirs=_allowed_dirs
            )
        )

        try:
            content = await asyncio.to_thread(self._read_file, path, abs_path)
            return ToolResult.ok(content, path=path)
        except ToolError as e:
            return ToolResult.fail(f"reading file: {e}")
        except OSError as e:
            logger.exception("读取文件 I/O 失败", path=path)
            return ToolResult.fail(f"reading file: {e}")

    def _read_file(self, rel_path: str, abs_path: str) -> str:
        """同步读取文件内容（由 asyncio.to_thread 调用）。

        Raises:
            ToolError: 文件不存在或读取失败时抛出。
        """
        if not os.path.isfile(abs_path):
            raise ToolError(f"file not found: {rel_path}")

        try:
            file_size = os.path.getsize(abs_path)

            with open(abs_path, "rb") as f:
                raw = f.read()
            if b"\x00" in raw[:_BINARY_CHECK_SIZE]:
                raise ToolError(f"binary file detected, skipped: {rel_path}")

            content = raw.decode("utf-8", errors="replace")
        except OSError as e:
            raise ToolError(f"读取文件失败: {e}") from e

        # 超过 100KB 截断
        truncated = False
        if file_size > _MAX_FILE_SIZE:
            content = content[:_MAX_FILE_SIZE]
            truncated = True

        # 带行号显示：格式 "  1→内容"
        lines = content.split("\n")
        max_num_len = max(len(str(len(lines))), 1)
        numbered_lines = []
        for i, line in enumerate(lines, 1):
            numbered_lines.append(f"{str(i).rjust(max_num_len)}→{line}")
        result = "\n".join(numbered_lines)

        if truncated:
            result += f"\n[... file truncated, total {file_size} bytes ...]"

        logger.debug("读取文件成功", path=rel_path, size=file_size, truncated=truncated)
        return f"Read file: {rel_path}\n{result}"


__all__ = ["ReadFileTool"]
