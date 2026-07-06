"""沙箱路径校验。

从 Sandbox 中提取的路径校验逻辑，独立为可测试模块。
"""

from __future__ import annotations

import os
from typing import Any, NamedTuple, NoReturn
from urllib.parse import unquote

import structlog

from codepilot_foundation.exceptions import SecurityError
from codepilot_foundation.protocols._audit import AuditLoggerProtocol
from codepilot_security.paths import resolve_workspace_path


class _NullAuditLogger:
    """符合 AuditLoggerProtocol 的空操作审计日志记录器。"""
    def log_command_blocked(self, command: str, reason: str, **details: Any) -> None: ...
    def log_path_blocked(self, path: str, reason: str, **details: Any) -> None: ...
    def log_operation_approved(self, operation: str, **details: Any) -> None: ...
    def log_operation_rejected(self, operation: str, **details: Any) -> None: ...
    def log_ssrf_blocked(self, url: str, reason: str, **details: Any) -> None: ...


_NULL_AUDIT = _NullAuditLogger()


logger = structlog.get_logger(__name__)


class ValidationResult(NamedTuple):
    """路径/命令校验结果。"""

    is_safe: bool
    reason: str


# write 操作禁止的敏感路径组件/文件名
_SENSITIVE_DIR_COMPONENTS: frozenset[str] = frozenset({".git", "__pycache__"})
_SENSITIVE_FILENAMES: frozenset[str] = frozenset(
    {
        ".codepilot.yml",
        ".codepilot_history.jsonl",
        ".env",
        ".env.local",
        ".env.production",
        ".env.development",
    }
)
# .git 目录内写操作额外检查的敏感文件名/目录名
_GIT_SENSITIVE_NAMES: frozenset[str] = frozenset(
    {"COMMIT_EDITMSG", "config", "index", "HEAD", "hooks"}
)


def _norm(path: str) -> str:
    """规范化路径用于比较（Windows 下小写化、统一分隔符）。"""
    return os.path.normcase(os.path.normpath(path))


def _is_subpath(child: str, parent: str) -> bool:
    """判断 child 是否等于 parent 或位于 parent 之内。"""
    n_child = _norm(child)
    n_parent = _norm(parent)
    if n_child == n_parent:
        return True
    return n_child.startswith(n_parent + os.sep)


def validate_path(
    path: str,
    operation: str,
    workspace_root: str,
    allowed_dirs: list[str],
    blocked_paths: list[str],
    audit_logger: AuditLoggerProtocol | None = None,
) -> ValidationResult:
    if audit_logger is None:
        audit_logger = _NULL_AUDIT
    if not path:
        return ValidationResult(False, "empty path")
    if not path.strip():
        return ValidationResult(False, "empty path")
    if "%00" in path:
        return ValidationResult(False, "null byte in path")
    if len(path) > 4096:
        return ValidationResult(False, "path too long")

    decoded_path = unquote(unquote(path))
    if "\x00" in decoded_path:
        return ValidationResult(False, "null byte in path")
    if decoded_path != path:
        path = decoded_path

    logger.debug("路径校验开始", path=path, operation=operation)

    resolved = _resolve_absolute_path(path, workspace_root, allowed_dirs)

    result = _check_blocked_paths(resolved, path, blocked_paths, audit_logger)
    if result is not None:
        return result

    result = _check_access_allowed(resolved, path, workspace_root, allowed_dirs, audit_logger)
    if result is not None:
        return result

    result = _check_sensitive_write(resolved, path, operation, audit_logger)
    if result is not None:
        return result

    logger.debug("路径校验通过", path=path, operation=operation)
    return ValidationResult(True, "OK")


def _resolve_absolute_path(
    path: str, workspace_root: str, allowed_dirs: list[str]
) -> str:
    try:
        resolved = resolve_workspace_path(
            path, workspace_root, allowed_dirs=allowed_dirs
        )
    except SecurityError:
        try:
            if os.path.isabs(path):
                resolved = os.path.realpath(path)
            else:
                resolved = os.path.realpath(os.path.join(workspace_root, path))
        except OSError as e:
            logger.exception("路径解析失败", path=path)
            raise SecurityError(f"路径解析失败: {path}: {e}") from e
    except OSError as e:
        logger.exception("路径解析失败", path=path)
        raise SecurityError(f"路径解析失败: {path}: {e}") from e
    return resolved


def _check_blocked_paths(
    resolved: str, path: str, blocked_paths: list[str], audit_logger: AuditLoggerProtocol
) -> ValidationResult | None:
    for bp in blocked_paths:
        if _is_subpath(resolved, bp):
            logger.warning("路径被阻止", path=path, blocked=bp)
            audit_logger.log_path_blocked(path=path, reason=f"path is blocked: {bp}")
            return ValidationResult(False, f"path is blocked: {bp}")
    return None


def _check_access_allowed(
    resolved: str, path: str, workspace_root: str, allowed_dirs: list[str], audit_logger: AuditLoggerProtocol
) -> ValidationResult | None:
    if not _is_path_allowed(resolved, workspace_root, allowed_dirs):
        logger.warning(
            "路径逃逸工作区",
            path=path,
            resolved=resolved,
            workspace=workspace_root,
        )
        reason = f"path escapes workspace root: {resolved} (workspace={workspace_root})"
        audit_logger.log_path_blocked(path=path, reason=reason)
        return ValidationResult(False, reason)
    return None


def _check_sensitive_write(
    resolved: str, path: str, operation: str, audit_logger: AuditLoggerProtocol
) -> ValidationResult | None:
    if operation.lower() == "write":
        sensitive = _check_sensitive_path(resolved)
        if sensitive:
            logger.warning("写入敏感路径被拒", path=path, sensitive=sensitive)
            reason = f"writing to sensitive path is not allowed: {sensitive}"
            audit_logger.log_path_blocked(path=path, reason=reason)
            return ValidationResult(False, reason)
    return None


def _is_path_allowed(
    resolved: str, workspace_root: str, allowed_dirs: list[str]
) -> bool:
    """检查解析后的路径是否在 workspace_root 或 allowed_dirs 内。"""
    if _is_subpath(resolved, workspace_root):
        return True
    return any(_is_subpath(resolved, ad) for ad in allowed_dirs)


def _check_sensitive_path(resolved: str) -> str:
    """检查 write 操作的目标是否为敏感路径。"""
    parts = resolved.split(os.sep)
    for part in parts:
        if part in _SENSITIVE_DIR_COMPONENTS:
            return part
    basename = os.path.basename(resolved)
    if basename in _SENSITIVE_FILENAMES:
        return basename
    if ".git" in parts and basename in _GIT_SENSITIVE_NAMES:
        return f".git/{basename}"
    return ""


__all__ = ["ValidationResult", "validate_path"]
