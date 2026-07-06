"""文件编辑工具 EditFileTool。

基于唯一匹配的搜索替换编辑文件，生成 diff 预览并请求审批。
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


class EditFileParams(BaseModel):
    """edit_file 工具参数模型。"""

    path: str = Field(description="要编辑的文件路径，相对于工作区根目录")
    old_string: str = Field(description="要替换的原始内容（必须在文件中唯一存在）")
    new_string: str = Field(description="替换为的新内容")


class EditFileTool(BaseTool):
    """搜索替换编辑文件，要求 old_string 唯一匹配。"""

    name = "edit_file"
    # 设计理由：file_edit 是非幂等操作——重试可能因文件已被修改
    # 导致 old_string 不匹配或匹配到错误位置。
    idempotent = False
    params_model = EditFileParams
    prompt_file = "edit_file.md"
    readonly = False
    default_tool_policy = ToolPolicy.ALLOWED_WITH_PERMISSION
    description = (
        "编辑文件：将文件中唯一匹配的 old_string 替换为 new_string。"
        "路径相对于工作区根目录。要求 old_string 在文件中唯一存在。"
        "操作前需审批确认。"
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
        path, old_string, new_string, abs_path = validated

        try:
            old_content = await asyncio.to_thread(self._read_file, abs_path)
            if old_content is None:
                return ToolResult.fail(f"file not found: {path}")

            count_result = self._count_occurrences(old_content, old_string, path)
            if isinstance(count_result, ToolResult):
                return count_result

            new_content = old_content.replace(old_string, new_string, 1)

            approved = await self._request_approval(
                approval, path, old_string, new_string, old_content, new_content
            )
            if not approved:
                logger.info("文件编辑被拒绝", path=path)
                return ToolResult.fail(f"file edit to '{path}' was not approved")

            await asyncio.to_thread(self._write_file, abs_path, new_content)
            logger.info("文件编辑成功", path=path)
            return ToolResult.ok(f"File edited: {path} (1 replacement)", path=path)

        except ToolError as e:
            return ToolResult.fail(f"editing file: {e}")
        except OSError as e:
            logger.exception("编辑文件 I/O 失败", path=path)
            return ToolResult.fail(f"editing file: {e}")

    def _read_file(self, abs_path: str) -> str | None:
        """Read file content, return None if not exists.

        Raises:
            ToolError: 读取失败（非不存在）时抛出。
        """
        if not os.path.isfile(abs_path):
            return None
        try:
            with open(abs_path, encoding="utf-8", errors="replace") as f:
                return f.read()
        except OSError as e:
            raise ToolError(f"读取文件失败: {e}") from e

    def _write_file(self, abs_path: str, content: str) -> None:
        try:
            atomic_write(abs_path, content)
        except OSError as e:
            raise ToolError(f"写入文件失败: {e}") from e

    def _generate_diff(self, rel_path: str, old_content: str, new_content: str) -> str:
        """生成 unified diff 预览。"""
        old_lines = old_content.splitlines(keepends=True)
        new_lines = new_content.splitlines(keepends=True)
        diff = difflib.unified_diff(
            old_lines,
            new_lines,
            fromfile=f"{rel_path} (old)",
            tofile=f"{rel_path} (new)",
            lineterm="",
        )
        return "".join(diff)

    def _validate_and_resolve_path(
        self, arguments: dict[str, Any], sandbox: SandboxProtocol | None = None
    ) -> tuple[str, str, str, str] | ToolResult:
        path = arguments.get("path", "")
        old_string = arguments.get("old_string", "")
        new_string = arguments.get("new_string", "")
        if not path:
            return ToolResult.fail("path parameter is required")
        if not old_string:
            return ToolResult.fail("old_string parameter is required")
        if "new_string" not in arguments:
            return ToolResult.fail("new_string parameter is required")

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
        return (path, old_string, new_string, abs_path)

    def _count_occurrences(self, content: str, old_str: str, path: str) -> int | ToolResult:
        count = content.count(old_str)
        if count == 0:
            return ToolResult.fail(f"old_string not found in {path}")
        if count > 1:
            return ToolResult.fail(
                f"old_string appears {count} times in {path}, expected unique match"
            )
        return count

    async def _request_approval(
        self,
        approval: ApprovalProtocol | None,
        path: str,
        old_string: str,
        new_string: str,
        old_content: str,
        new_content: str,
    ) -> bool:
        if approval is None or "file_edit" not in self.require_approval_for:
            return True
        diff_text = self._generate_diff(path, old_content, new_content)
        approved = await approval.request_approval(
            "file_edit",
            {
                "path": path,
                "old_string": old_string,
                "new_string": new_string,
                "diff": diff_text,
            },
        )
        return approved


__all__ = ["EditFileTool"]
