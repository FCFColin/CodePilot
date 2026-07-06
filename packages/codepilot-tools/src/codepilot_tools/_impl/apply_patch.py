"""apply_patch 工具 — unified-diff 格式补丁应用。

接受 unified-diff 格式的补丁输入，解析并应用到工作区文件。
支持多文件修改、新增文件和删除文件。

参考：cline 的 apply-patch-parser.ts + apply-patch.ts、codepilot 的 patch.ts。
Python 生态：自研 unified-diff 解析器（无需外部依赖）。
"""

from __future__ import annotations

import asyncio
import os
import re
from typing import Any

import structlog
from codepilot_foundation.exceptions import ToolError
from codepilot_foundation.utils import atomic_write
from codepilot_security.paths import resolve_workspace_path
from pydantic import BaseModel, Field

from codepilot_tools._base import BaseTool
from codepilot_tools._impl._formatting import ToolPolicy
from codepilot_tools.registry import (
    DEFAULT_APPROVAL_OPS,
    ApprovalProtocol,
    SandboxProtocol,
    ToolResult,
)

logger = structlog.get_logger(__name__)


# ============================================================================
# Unified-diff 解析器
# ============================================================================


class PatchHunk:
    """单个 hunk（差异块）。"""

    def __init__(
        self, old_start: int, old_count: int, new_start: int, new_count: int
    ) -> None:
        self.old_start = old_start
        self.old_count = old_count
        self.new_start = new_start
        self.new_count = new_count
        self.lines: list[
            tuple[str, str]
        ] = []  # (prefix, content): prefix is ' ', '+', '-'


class FilePatch:
    """单个文件的补丁。"""

    def __init__(
        self,
        old_path: str,
        new_path: str,
        is_new: bool = False,
        is_delete: bool = False,
    ) -> None:
        self.old_path = old_path
        self.new_path = new_path
        self.is_new = is_new
        self.is_delete = is_delete
        self.hunks: list[PatchHunk] = []


_HUNK_HEADER_RE = re.compile(r"^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@")


def _parse_file_header(lines: list[str], i: int) -> tuple[str, str, int]:
    old_path = lines[i][4:].split("\t")[0].strip()
    if old_path.startswith("a/"):
        old_path = old_path[2:]
    if old_path == "/dev/null":
        old_path = ""
    i += 1
    if i >= len(lines) or not lines[i].startswith("+++ "):
        raise ValueError(f"缺少 +++ 行（在第 {i} 行）")
    new_path = lines[i][4:].split("\t")[0].strip()
    if new_path.startswith("b/"):
        new_path = new_path[2:]
    if new_path == "/dev/null":
        new_path = ""
    i += 1
    return old_path, new_path, i


def _parse_hunk_header(lines: list[str], i: int) -> tuple[int, int, int, int, int]:
    match = _HUNK_HEADER_RE.match(lines[i])
    if not match:
        raise ValueError(f"无效的 hunk 头（在第 {i} 行）")
    old_start = int(match.group(1))
    old_count = int(match.group(2)) if match.group(2) else 1
    new_start = int(match.group(3))
    new_count = int(match.group(4)) if match.group(4) else 1
    i += 1
    return old_start, old_count, new_start, new_count, i


def _parse_hunk_body(lines: list[str], i: int) -> tuple[list[tuple[str, str]], int]:
    hunk_lines: list[tuple[str, str]] = []
    while i < len(lines):
        line = lines[i]
        if line.startswith("--- ") or line.startswith("@@ "):
            break
        if (
            line.startswith(" ")
            or line.startswith("+")
            or line.startswith("-")
            or line == ""
        ):
            if line == "":
                hunk_lines.append((" ", ""))
            else:
                prefix = line[0]
                content = line[1:]
                hunk_lines.append((prefix, content))
            i += 1
        else:
            break
    return hunk_lines, i


def parse_unified_diff(patch_text: str) -> list[FilePatch]:
    lines = patch_text.splitlines()
    if not lines:
        raise ValueError("补丁为空")

    patches: list[FilePatch] = []
    current_patch: FilePatch | None = None
    current_hunk: PatchHunk | None = None
    i = 0

    while i < len(lines) and not lines[i].startswith("--- "):
        i += 1

    while i < len(lines):
        line = lines[i]

        if line.startswith("--- "):
            old_path, new_path, i = _parse_file_header(lines, i)
            is_new = old_path == "" or old_path == "/dev/null"
            is_delete = new_path == "" or new_path == "/dev/null"
            primary_path = new_path if not is_delete else old_path
            current_patch = FilePatch(
                old_path=old_path or primary_path,
                new_path=new_path or primary_path,
                is_new=is_new,
                is_delete=is_delete,
            )
            patches.append(current_patch)
            continue

        if line.startswith("@@ ") and current_patch is not None:
            old_start, old_count, new_start, new_count, i = _parse_hunk_header(lines, i)
            current_hunk = PatchHunk(old_start, old_count, new_start, new_count)
            current_patch.hunks.append(current_hunk)
            continue

        if current_hunk is not None and (
            line.startswith(" ")
            or line.startswith("+")
            or line.startswith("-")
            or line == ""
        ):
            hunk_lines, i = _parse_hunk_body(lines, i)
            current_hunk.lines.extend(hunk_lines)
            continue

        i += 1

    return patches


def apply_hunk(content_lines: list[str], hunk: PatchHunk) -> list[str]:
    """将单个 hunk 应用到文件内容行列表。

    Args:
        content_lines: 原始文件内容行列表。
        hunk: 要应用的 hunk。

    Returns:
        修改后的内容行列表。

    Raises:
        ValueError: hunk 无法匹配时抛出。
    """
    # hunk 行号从 1 开始
    start_idx = hunk.old_start - 1
    if start_idx < 0:
        start_idx = 0

    # 验证上下文行匹配
    result = list(content_lines)
    new_lines: list[str] = []
    old_idx = start_idx

    for prefix, content in hunk.lines:
        if prefix == " ":
            # 上下文行：验证匹配
            if old_idx >= len(result):
                raise ValueError(
                    f"上下文行超出范围（行 {old_idx + 1}），文件可能已修改"
                )
            actual = result[old_idx].rstrip("\n")
            if actual != content:
                raise ValueError(
                    f"上下文行不匹配（期望行 {old_idx + 1}）:\n"
                    f"  期望: {content[:100]}\n"
                    f"  实际: {actual[:100]}"
                )
            new_lines.append(content)
            old_idx += 1
        elif prefix == "-":
            # 删除行：验证匹配
            if old_idx >= len(result):
                raise ValueError(f"删除行超出范围（行 {old_idx + 1}），文件可能已修改")
            actual = result[old_idx].rstrip("\n")
            if actual != content:
                raise ValueError(
                    f"删除行不匹配（期望行 {old_idx + 1}）:\n"
                    f"  期望: {content[:100]}\n"
                    f"  实际: {actual[:100]}"
                )
            old_idx += 1
        elif prefix == "+":
            # 新增行
            new_lines.append(content)

    # 替换 old_start 到 old_idx 的内容为 new_lines
    result[start_idx:old_idx] = new_lines
    return result


# ============================================================================
# apply_patch 工具
# ============================================================================


class ApplyPatchParams(BaseModel):
    """apply_patch 工具参数模型。"""

    patch: str = Field(
        description="unified-diff 格式的补丁文本。支持多文件修改。"
        "每个文件补丁必须包含 --- 和 +++ 头以及 @@ hunk 标记。"
    )


class ApplyPatchTool(BaseTool):
    """应用 unified-diff 格式补丁到工作区文件。

    支持文件修改、新增和删除。操作前需审批确认。
    复用 TrackedToolWrapper 进行 undo 追踪和 Git auto-commit。
    """

    name = "apply_patch"
    idempotent = False
    params_model = ApplyPatchParams
    prompt_file = "apply_patch.md"
    readonly = False
    default_tool_policy = ToolPolicy.ALLOWED_WITH_PERMISSION
    description = (
        "应用 unified-diff 格式的补丁到工作区文件。"
        "支持多文件修改、新增和删除。"
        "补丁必须包含标准的 ---/+++ 文件头和 @@ hunk 标记。"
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
        patch_text = arguments.get("patch", "")
        if not patch_text or not patch_text.strip():
            return ToolResult.fail("patch parameter is required and must not be empty")

        try:
            patches = parse_unified_diff(patch_text)
        except ValueError as e:
            logger.warning("补丁解析失败", error=str(e))
            return ToolResult.fail(f"patch parsing failed: {e}")

        if not patches:
            return ToolResult.fail("no file patches found in the input")

        _allowed_dirs = getattr(sandbox, "allowed_dirs", None) if sandbox else None
        results: list[str] = []

        for file_patch in patches:
            result = await self._apply_single_patch(
                file_patch, sandbox, approval, _allowed_dirs
            )
            if isinstance(result, ToolResult):
                return result
            results.append(result)

        summary = "\n".join(results)
        logger.info("补丁应用完成", files=len(patches))
        return ToolResult.ok(f"Patch applied successfully:\n{summary}")

    def _format_diff_preview(self, file_patch: FilePatch) -> str:
        """格式化 diff 预览文本。"""
        lines = []
        old_label = "/dev/null" if file_patch.is_new else file_patch.old_path
        new_label = "/dev/null" if file_patch.is_delete else file_patch.new_path
        lines.append(f"--- {old_label}")
        lines.append(f"+++ {new_label}")
        for hunk in file_patch.hunks:
            lines.append(
                f"@@ -{hunk.old_start},{hunk.old_count} +{hunk.new_start},{hunk.new_count} @@"
            )
            for prefix, content in hunk.lines:
                lines.append(f"{prefix}{content}")
        return "\n".join(lines)

    def _extract_new_content(self, file_patch: FilePatch) -> str:
        """从补丁中提取新文件内容。"""
        lines = []
        for hunk in file_patch.hunks:
            for prefix, content in hunk.lines:
                if prefix in (" ", "+"):
                    lines.append(content)
        return "\n".join(lines) + "\n" if lines else ""

    def _apply_patches_to_content(self, old_content: str, file_patch: FilePatch) -> str:
        """将所有 hunk 应用到文件内容。"""
        content_lines = old_content.splitlines()
        # 从后往前应用 hunk，避免行号偏移
        for hunk in reversed(file_patch.hunks):
            content_lines = apply_hunk(content_lines, hunk)
        return "\n".join(content_lines) + "\n" if content_lines else ""

    def _read_file(self, abs_path: str) -> str | None:
        """读取文件内容。"""
        if not os.path.isfile(abs_path):
            return None
        with open(abs_path, encoding="utf-8", errors="replace") as f:
            return f.read()

    def _write_file(self, abs_path: str, content: str) -> None:
        """写入文件。"""
        try:
            atomic_write(abs_path, content)
        except OSError as e:
            raise ToolError(f"写入文件失败: {e}") from e

    def _delete_file(self, abs_path: str) -> None:
        try:
            os.remove(abs_path)
        except OSError as e:
            raise ToolError(f"删除文件失败: {e}") from e

    async def _apply_single_patch(
        self,
        file_patch: FilePatch,
        sandbox: SandboxProtocol | None,
        approval: ApprovalProtocol | None,
        allowed_dirs: list[str] | None,
    ) -> str | ToolResult:
        file_path = (
            file_patch.new_path if not file_patch.is_delete else file_patch.old_path
        )
        if not file_path:
            return ToolResult.fail("could not determine file path from patch")

        if sandbox is not None:
            result = sandbox.validate_path(file_path, "write")
            if not result.is_safe:
                logger.warning("路径校验失败", path=file_path, reason=result.reason)
                return ToolResult.fail(f"path validation failed: {result.reason}")

        abs_path = str(
            resolve_workspace_path(
                file_path, self.workspace_root, allowed_dirs=allowed_dirs
            )
        )

        diff_preview = self._format_diff_preview(file_patch)
        if approval is not None and "file_write" in self.require_approval_for:
            approved = await approval.request_approval(
                "file_write",
                {"path": file_path, "diff": diff_preview},
            )
            if not approved:
                logger.info("补丁应用被拒绝", path=file_path)
                return ToolResult.fail(
                    f"patch application to '{file_path}' was not approved"
                )

        try:
            if file_patch.is_delete:
                await self._handle_delete(abs_path)
                return f"Deleted: {file_path}"
            if file_patch.is_new:
                new_content = self._extract_new_content(file_patch)
                await self._handle_modify(abs_path, new_content)
                line_count = new_content.count("\n") + 1
                return f"Created: {file_path} ({line_count} lines)"
            old_content = await asyncio.to_thread(self._read_file, abs_path)
            if old_content is None:
                return ToolResult.fail(f"file not found: {file_path}")
            new_content = self._apply_patches_to_content(old_content, file_patch)
            await self._handle_modify(abs_path, new_content)
            changes = (
                sum(
                    1 for prefix, _ in file_patch.hunks[0].lines if prefix in ("+", "-")
                )
                if file_patch.hunks
                else 0
            )
            return f"Modified: {file_path} ({changes} line changes)"
        except ToolError as e:
            return ToolResult.fail(f"applying patch to {file_path}: {e}")
        except ValueError as e:
            return ToolResult.fail(f"patch context mismatch in {file_path}: {e}")
        except OSError as e:
            logger.exception("补丁应用 I/O 失败", path=file_path)
            return ToolResult.fail(f"I/O error applying patch to {file_path}: {e}")

    async def _handle_delete(self, abs_path: str) -> None:
        await asyncio.to_thread(self._delete_file, abs_path)

    async def _handle_modify(self, abs_path: str, new_content: str) -> None:
        await asyncio.to_thread(self._write_file, abs_path, new_content)


__all__ = ["ApplyPatchTool"]
