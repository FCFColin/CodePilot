"""目录列表工具 ListFilesTool。

递归列出目录树，支持深度限制和忽略过滤。
I/O 异常包装为 ToolError，由 execute 捕获并转为错误字符串。
"""

from __future__ import annotations

import asyncio
import os
from typing import Any

import structlog

from codepilot_foundation.exceptions import SecurityError, ToolError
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
# 默认忽略的目录名
_DEFAULT_IGNORE: list[str] = ["__pycache__", ".git", "node_modules", ".venv"]
# 最大条目数
_MAX_ENTRIES = 200


class ListFilesTool(BaseTool):
    """递归列出目录树。"""

    name = "list_files"
    idempotent = True
    prompt_file = "list_files.md"
    readonly = True
    default_tool_policy = ToolPolicy.ALLOWED_WITHOUT_PERMISSION
    description = (
        "递归列出指定目录的文件树。路径相对于工作区根目录。"
        "支持深度限制和目录忽略过滤。超过 200 个条目时截断。"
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
                    "description": "要列出的目录路径，相对于工作区根目录",
                    "default": ".",
                },
                "max_depth": {
                    "type": "integer",
                    "description": "最大递归深度",
                    "default": 3,
                },
                "ignore": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "要忽略的目录名列表",
                    "default": _DEFAULT_IGNORE,
                },
            },
            "required": [],
            "additionalProperties": False,
        }

    async def _execute(
        self,
        arguments: dict[str, Any],
        sandbox: SandboxProtocol | None = None,
        approval: ApprovalProtocol | None = None,
    ) -> ToolResult:
        validated = self._validate_path(arguments, sandbox)
        if isinstance(validated, ToolResult):
            return validated
        path, max_depth, ignore, abs_path = validated

        try:
            entries = await asyncio.to_thread(
                self._build_tree, abs_path, path, max_depth, ignore
            )
        except ToolError as e:
            return ToolResult.fail(f"listing files: {e}")
        except OSError as e:
            logger.exception("列目录 I/O 失败", path=path)
            return ToolResult.fail(f"listing files: {e}")

        if not entries:
            return ToolResult.ok(
                f"Listed 0 entries in {path}:\n(empty or not a directory)"
            )

        total = len(entries)
        tree = self._format_tree_output(entries)
        logger.debug("列目录成功", path=path, total=total)
        return ToolResult.ok(f"Listed {total} entries in {path}:\n{tree}", path=path)

    def _validate_path(
        self, arguments: dict[str, Any], sandbox: SandboxProtocol | None = None
    ) -> tuple[str, int, list[str], str] | ToolResult:
        path = arguments.get("path", ".")
        max_depth = arguments.get("max_depth", 3)
        ignore = arguments.get("ignore", _DEFAULT_IGNORE)

        if len(path) > _MAX_PATH_LENGTH:
            logger.warning("路径超长", path_length=len(path))
            return ToolResult.fail(f"path too long (max {_MAX_PATH_LENGTH} chars)")

        if sandbox is not None:
            result = sandbox.validate_path(path, "read")
            if not result.is_safe:
                logger.warning("路径校验失败", path=path, reason=result.reason)
                return ToolResult.fail(f"path validation failed: {result.reason}")

        _allowed_dirs = getattr(sandbox, "allowed_dirs", None) if sandbox else None
        try:
            abs_path = str(
                resolve_workspace_path(
                    path, self.workspace_root, allowed_dirs=_allowed_dirs
                )
            )
        except SecurityError as e:
            logger.warning("路径校验失败", path=path, error=str(e))
            return ToolResult.fail(f"path validation failed: {e}")

        return (path, max_depth, ignore, abs_path)

    @staticmethod
    def _format_tree_output(entries: list[str]) -> str:
        total = len(entries)
        if total > _MAX_ENTRIES:
            displayed = entries[:_MAX_ENTRIES]
            remaining = total - _MAX_ENTRIES
            tree = "\n".join(displayed)
            tree += f"\n[... {remaining} more entries ...]"
        else:
            tree = "\n".join(entries)
        return tree

    def _build_tree(
        self, abs_path: str, rel_path: str, max_depth: int, ignore: list[str]
    ) -> list[str]:
        """同步构建目录树条目列表（由 asyncio.to_thread 调用）。

        Raises:
            ToolError: 列目录失败时抛出。
        """
        if not os.path.isdir(abs_path):
            return []

        entries: list[str] = []
        self._collect_entries(abs_path, "", max_depth, 0, set(ignore), entries)
        return entries

    def _collect_entries(
        self,
        abs_dir: str,
        prefix: str,
        max_depth: int,
        current_depth: int,
        ignore: set[str],
        entries: list[str],
    ) -> None:
        """递归收集目录条目，生成树状结构。

        单个条目读取失败时跳过，不影响整体结果。
        """
        if current_depth > max_depth:
            return

        try:
            items = sorted(os.listdir(abs_dir))
        except OSError:
            return

        # 过滤忽略项
        items = [item for item in items if item not in ignore]

        for i, item in enumerate(items):
            # 达到上限停止
            if len(entries) >= _MAX_ENTRIES * 2:
                return

            is_last = i == len(items) - 1
            connector = "└── " if is_last else "├── "
            item_path = os.path.join(abs_dir, item)
            is_dir = os.path.isdir(item_path)
            display_name = item + "/" if is_dir else item
            entries.append(f"{prefix}{connector}{display_name}")

            # 递归子目录
            if is_dir and current_depth < max_depth:
                extension = "    " if is_last else "│   "
                self._collect_entries(
                    item_path,
                    prefix + extension,
                    max_depth,
                    current_depth + 1,
                    ignore,
                    entries,
                )


__all__ = ["ListFilesTool"]
