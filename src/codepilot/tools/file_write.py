"""文件写入工具 WriteFileTool。

写入文件（UTF-8），自动创建父目录，生成 diff 预览并请求审批。
I/O 异常包装为 ToolError，由 execute 捕获并转为错误字符串。
"""

from __future__ import annotations

import asyncio
import contextlib
import difflib
import os
import tempfile
from typing import Any

import structlog

from codepilot.exceptions import ToolError
from codepilot.security.paths import resolve_workspace_path
from codepilot.tools.registry import (
    DEFAULT_APPROVAL_OPS,
    ApprovalProtocol,
    BaseTool,
    SandboxProtocol,
    ToolResult,
)

logger = structlog.get_logger(__name__)


class WriteFileTool(BaseTool):
    """写入文件，支持创建/覆写，生成 diff 预览。"""

    name = "write_file"
    # 设计理由：file_write 是非幂等操作——重试可能覆盖其他进程在两次调用间写入的内容。
    # 标记为 idempotent=False 意味着超时后不会自动重试，需手动确认。
    idempotent = False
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

    def get_parameters(self) -> dict[str, Any]:
        """返回参数 JSON Schema。"""
        return {
            "type": "object",
            "properties": {
                "path": {
                    "type": "string",
                    "description": "要写入的文件路径，相对于工作区根目录",
                },
                "content": {
                    "type": "string",
                    "description": "要写入的文件内容",
                },
            },
            "required": ["path", "content"],
            "additionalProperties": False,
        }

    async def _execute(
        self,
        arguments: dict[str, Any],
        sandbox: SandboxProtocol | None = None,
        approval: ApprovalProtocol | None = None,
    ) -> ToolResult:
        """执行文件写入。

        Args:
            arguments: 工具参数，必须包含 path 和 content。
            sandbox: 可选沙箱校验器。
            approval: 可选审批器，file_write 在 require_approval_for 中时需审批。

        Returns:
            ToolResult，成功时 data 为写入信息；失败时 success 为 False。
        """
        path = arguments.get("path", "")
        content = arguments.get("content", "")
        if not path:
            return ToolResult.fail("path parameter is required")

        # sandbox 路径校验
        if sandbox is not None:
            result = sandbox.validate_path(path, "write")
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

        # 生成 diff 预览
        old_content = await asyncio.to_thread(self._read_existing, abs_path)
        diff_text = self._generate_diff(path, old_content, content)

        # 审批检查
        if approval is not None and "file_write" in self.require_approval_for:
            approved = await approval.request_approval(
                "file_write",
                {"path": path, "content": content, "diff": diff_text},
            )
            if not approved:
                logger.info("文件写入被拒绝", path=path)
                return ToolResult.fail(f"file write to '{path}' was not approved")

        # 执行写入
        try:
            await asyncio.to_thread(self._write_file, abs_path, content)
        except ToolError as e:
            return ToolResult.fail(f"writing file: {e}")
        except OSError as e:
            logger.exception("写入文件 I/O 失败", path=path)
            return ToolResult.fail(f"writing file: {e}")

        # 统计行数和字节数
        line_count = content.count("\n") + (1 if content else 0)
        byte_count = len(content.encode("utf-8"))
        logger.info("文件写入成功", path=path, lines=line_count, bytes=byte_count)
        return ToolResult.ok(
            f"File written: {path} ({line_count} lines, {byte_count} bytes)",
            path=path,
        )

    def _read_existing(self, abs_path: str) -> str | None:
        """读取已存在的文件内容，不存在返回 None。

        Raises:
            ToolError: 读取失败（非不存在）时抛出。
        """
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
        """生成简单 diff。新文件全部为新增行（+ 前缀）。"""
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
        """原子写入文件：先写临时文件，再 rename 替换。

        Raises:
            ToolError: 写入失败时抛出。
        """
        parent = os.path.dirname(abs_path)
        try:
            if parent and not os.path.isdir(parent):
                os.makedirs(parent, exist_ok=True)
            # 原子写入：先写临时文件
            fd, tmp_path = tempfile.mkstemp(
                suffix=".tmp",
                dir=parent,
            )
            try:
                with os.fdopen(fd, "w", encoding="utf-8") as f:
                    f.write(content)
                # 原子替换
                os.replace(tmp_path, abs_path)
            except BaseException:
                # 清理临时文件
                with contextlib.suppress(OSError):
                    os.unlink(tmp_path)
                raise
        except OSError as e:
            raise ToolError(f"写入文件失败: {e}") from e


__all__ = ["WriteFileTool"]
