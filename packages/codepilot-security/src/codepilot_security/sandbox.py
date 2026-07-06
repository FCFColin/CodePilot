"""沙箱 Sandbox。

对文件路径与 shell 命令进行安全校验，满足 tools/registry.py 中的
SandboxProtocol 协议。路径校验委托给 _path_validator 模块；
命令校验通过 CommandFilter 检查黑名单/白名单/交互式/提权。

Windows 兼容：路径比较统一使用 os.path.normcase 处理大小写与分隔符差异。

异常处理：路径解析等 I/O 操作的异常包装为 SecurityError 抛出；
正常校验拒绝通过 ValidationResult 返回（不抛异常）。
"""

from __future__ import annotations

import os
import re
from typing import Any

import structlog

from codepilot_foundation.exceptions import SecurityError
from codepilot_foundation.protocols._audit import AuditLoggerProtocol
from codepilot_security._path_validator import (
    ValidationResult,
)
from codepilot_security._path_validator import (
    validate_path as _validate_path,
)
from codepilot_security.command_filter import CommandFilter, _redact_command_for_log
from codepilot_security.defaults import (
    default_blocked_paths,
    default_command_blacklist,
    default_command_whitelist,
)

logger = structlog.get_logger(__name__)

# 链式命令分隔符正则
_CHAIN_SPLIT_PATTERN = re.compile(r"\n|\r|\|\||&&|\||;")
# 重定向正则
_REDIRECT_PATTERN = re.compile(r"(?:\d*&?>|&)>?\s*(\S+)")


class Sandbox:
    """路径与命令沙箱校验器，满足 SandboxProtocol 协议。"""

    def __init__(
        self,
        workspace_root: str,
        allowed_dirs: list[str] | None = None,
        blocked_paths: list[str] | None = None,
        command_blacklist: list[str] | None = None,
        command_whitelist_mode: bool = False,
        command_whitelist: list[str] | None = None,
        audit_logger: AuditLoggerProtocol | None = None,
    ) -> None:
        try:
            self.workspace_root: str = os.path.realpath(workspace_root)
        except OSError as e:
            raise SecurityError(f"解析 workspace_root 失败: {e}") from e

        self._audit_logger = audit_logger

        try:
            self.allowed_dirs = [os.path.realpath(d) for d in (allowed_dirs or [])]
        except OSError as e:
            raise SecurityError(f"解析 allowed_dir 失败: {e}") from e

        raw_blocked = (
            blocked_paths if blocked_paths is not None else default_blocked_paths()
        )
        try:
            self.blocked_paths = [
                os.path.realpath(os.path.expanduser(p)) for p in raw_blocked
            ]
        except OSError as e:
            raise SecurityError(f"解析 blocked_path 失败: {e}") from e

        raw_blacklist = (
            command_blacklist
            if command_blacklist is not None
            else default_command_blacklist()
        )
        raw_whitelist = (
            command_whitelist
            if command_whitelist is not None
            else default_command_whitelist()
        )
        self.command_filter: CommandFilter = CommandFilter(
            blacklist=raw_blacklist,
            whitelist_mode=command_whitelist_mode,
            whitelist=raw_whitelist,
        )

        logger.debug(
            "沙箱初始化完成",
            workspace_root=self.workspace_root,
            allowed_dirs_count=len(self.allowed_dirs),
            blocked_paths_count=len(self.blocked_paths),
        )

    # ------------------------------------------------------------------
    # validate_path（委托到 _path_validator）
    # ------------------------------------------------------------------

    def validate_path(self, path: str, operation: str = "read") -> ValidationResult:
        """校验路径是否允许指定操作。"""
        return _validate_path(
            path=path,
            operation=operation,
            workspace_root=self.workspace_root,
            allowed_dirs=self.allowed_dirs,
            blocked_paths=self.blocked_paths,
            audit_logger=self._audit_logger,
        )

    # ------------------------------------------------------------------
    # validate_command
    # ------------------------------------------------------------------

    def _log_blocked(self, command: str, reason: str) -> None:
        if self._audit_logger:
            self._audit_logger.log_command_blocked(
                command=command, reason=reason
            )

    def validate_command(self, command: str) -> ValidationResult:
        if not command or not command.strip():
            return ValidationResult(False, "empty command")

        logger.debug("命令校验开始", command=_redact_command_for_log(command))

        result = self._check_redirects(command)
        if result is not None:
            return result

        result = self._check_chain_segments(command)
        if result is not None:
            return result

        logger.debug("命令校验通过", command=_redact_command_for_log(command))
        return ValidationResult(True, "OK")

    def _check_redirects(self, command: str) -> ValidationResult | None:
        for match in _REDIRECT_PATTERN.finditer(command):
            redirect_path = match.group(1)
            try:
                resolved_redirect = _validate_path(
                    redirect_path,
                    operation="read",
                    workspace_root=self.workspace_root,
                    allowed_dirs=self.allowed_dirs,
                    blocked_paths=self.blocked_paths,
                )
                if not resolved_redirect.is_safe:
                    reason = (
                        f"redirect to path outside workspace "
                        f"not allowed: {redirect_path}"
                    )
                    self._log_blocked(command, reason)
                    return ValidationResult(False, reason)
            except SecurityError as e:
                reason = f"redirect path resolution failed: {redirect_path}: {e}"
                self._log_blocked(command, reason)
                return ValidationResult(False, reason)
        return None

    def _check_chain_segments(self, command: str) -> ValidationResult | None:
        segments = _CHAIN_SPLIT_PATTERN.split(command)
        for seg in segments:
            seg = seg.strip()
            if not seg:
                continue
            ok, msg = self.command_filter.check(seg)
            if not ok:
                logger.warning(
                    "链式命令段被拒",
                    command=_redact_command_for_log(command),
                    segment=seg,
                    reason=msg,
                )
                reason = f"chain segment '{seg}' rejected: {msg}"
                self._log_blocked(command, reason)
                return ValidationResult(False, reason)
        return None


__all__ = ["Sandbox", "ValidationResult"]
