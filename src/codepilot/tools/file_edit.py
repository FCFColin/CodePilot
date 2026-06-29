"""文件编辑工具 EditFileTool。

基于唯一匹配的搜索替换编辑文件，生成 diff 预览并请求审批。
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


class EditFileTool(BaseTool):
    """搜索替换编辑文件，要求 old_string 唯一匹配。"""

    name = "edit_file"
    # 设计理由：file_edit 是非幂等操作——重试可能因文件已被修改
    # 导致 old_string 不匹配或匹配到错误位置。
    idempotent = False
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

    def get_parameters(self) -> dict[str, Any]:
        """返回参数 JSON Schema。"""
        return {
            "type": "object",
            "properties": {
                "path": {
                    "type": "string",
                    "description": "要编辑的文件路径，相对于工作区根目录",
                },
                "old_string": {
                    "type": "string",
                    "description": "要替换的原始内容（必须在文件中唯一存在）",
                },
                "new_string": {
                    "type": "string",
                    "description": "替换为的新内容",
                },
            },
            "required": ["path", "old_string", "new_string"],
            "additionalProperties": False,
        }

    async def _execute(
        self,
        arguments: dict[str, Any],
        sandbox: SandboxProtocol | None = None,
        approval: ApprovalProtocol | None = None,
    ) -> ToolResult:
        """执行文件编辑。

        Args:
            arguments: 工具参数，必须包含 path、old_string、new_string。
            sandbox: 可选沙箱校验器。
            approval: 可选审批器，file_edit 在 require_approval_for 中时需审批。

        Returns:
            ToolResult，成功时 data 为编辑信息；失败时 success 为 False。
        """
        path = arguments.get("path", "")
        old_string = arguments.get("old_string", "")
        new_string = arguments.get("new_string", "")
        if not path:
            return ToolResult.fail("path parameter is required")
        if not old_string:
            return ToolResult.fail("old_string parameter is required")
        if "new_string" not in arguments:
            return ToolResult.fail("new_string parameter is required")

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

        try:
            # 读取原文件内容
            old_content = await asyncio.to_thread(self._read_file, abs_path)
            if old_content is None:
                return ToolResult.fail(f"file not found: {path}")

            # 查找 old_string 出现次数，要求唯一匹配
            count = old_content.count(old_string)
            if count == 0:
                return ToolResult.fail(f"old_string not found in {path}")
            if count > 1:
                return ToolResult.fail(
                    f"old_string appears {count} times in {path}, expected unique match"
                )

            # 生成新内容
            new_content = old_content.replace(old_string, new_string, 1)

            # 生成 diff 预览
            diff_text = self._generate_diff(path, old_content, new_content)

            # 审批检查
            if approval is not None and "file_edit" in self.require_approval_for:
                approved = await approval.request_approval(
                    "file_edit",
                    {
                        "path": path,
                        "old_string": old_string,
                        "new_string": new_string,
                        "diff": diff_text,
                    },
                )
                if not approved:
                    logger.info("文件编辑被拒绝", path=path)
                    return ToolResult.fail(f"file edit to '{path}' was not approved")

            # 执行替换并写回
            await asyncio.to_thread(self._write_file, abs_path, new_content)
            logger.info("文件编辑成功", path=path)
            return ToolResult.ok(f"File edited: {path} (1 replacement)", path=path)

        except ToolError as e:
            return ToolResult.fail(f"editing file: {e}")
        except OSError as e:
            logger.exception("编辑文件 I/O 失败", path=path)
            return ToolResult.fail(f"editing file: {e}")

    def _read_file(self, abs_path: str) -> str | None:
        """同步读取文件，不存在返回 None。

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


__all__ = ["EditFileTool"]
