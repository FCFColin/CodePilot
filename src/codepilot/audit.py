"""本地安全事件日志通道 AuditLogger。

记录安全相关的敏感操作（命令/路径拦截、操作审批、YOLO 模式切换），
以 JSON Lines 追加写入 ``~/.codepilot/audit.jsonl``，与主日志通道分离，
方便事后排查"做过什么危险操作"。

定位说明：本工具是单用户本地 CLI，这里只保留一个轻量的本地安全留痕，
不做 HMAC 签名、哈希链防篡改、日志轮转等重型合规设施（那些对单机本地
场景收益极低却显著增加维护面）。
"""

from __future__ import annotations

import contextlib
import json
import os
import threading
from datetime import UTC, datetime
from enum import StrEnum
from pathlib import Path
from typing import Any

import structlog


class AuditEventType(StrEnum):
    """安全事件类型。"""

    YOLO_MODE_TOGGLE = "YOLO_MODE_TOGGLE"
    COMMAND_BLOCKED = "COMMAND_BLOCKED"
    PATH_BLOCKED = "PATH_BLOCKED"
    OPERATION_APPROVED = "OPERATION_APPROVED"
    OPERATION_REJECTED = "OPERATION_REJECTED"
    SSRF_BLOCKED = "SSRF_BLOCKED"


# 审计日志目录与文件路径（惰性初始化，避免模块导入时受 monkeypatch 影响）
_AUDIT_DIR: Path | None = None


def _get_audit_dir() -> Path:
    global _AUDIT_DIR
    if _AUDIT_DIR is None:
        _AUDIT_DIR = Path(os.path.expanduser("~")) / ".codepilot"
    return _AUDIT_DIR

# user_input 字段最大保留长度（超出截断）
_MAX_USER_INPUT_LENGTH = 256
_TRUNCATION_SUFFIX = "...[truncated]"

# 目录权限：仅属主读写执行
_DIR_PERMISSIONS = 0o700


def _sanitize_user_input(value: str | None) -> str | None:
    """脱敏并截断用户输入，防止安全日志中保留过长内容。"""
    if value is None:
        return None
    if len(value) <= _MAX_USER_INPUT_LENGTH:
        return value
    return value[:_MAX_USER_INPUT_LENGTH] + _TRUNCATION_SUFFIX


def _ensure_audit_dir() -> None:
    """确保审计日志目录存在且权限正确（仅属主可访问）。"""
    audit_dir = _get_audit_dir()
    if not audit_dir.exists():
        audit_dir.mkdir(parents=True, mode=_DIR_PERMISSIONS, exist_ok=True)
        # mkdir 的 mode 受 umask 影响，显式 chmod 确保权限
        with contextlib.suppress(OSError):
            audit_dir.chmod(_DIR_PERMISSIONS)


class AuditLogger:
    """轻量本地安全事件日志记录器。

    将安全事件以 JSON Lines 追加写入审计文件。写入失败不会中断业务流程。

    用法::

        from codepilot.audit import audit_logger, AuditEventType

        audit_logger.log(AuditEventType.COMMAND_BLOCKED,
                         user_input="rm -rf /", reason="blacklisted")
    """

    def __init__(self, audit_file: Path | None = None) -> None:
        self._audit_file: Path = audit_file or _get_audit_dir() / "audit.jsonl"
        self._lock = threading.Lock()
        self._logger = structlog.get_logger("audit")

    def log(self, event_type: AuditEventType, **details: Any) -> None:
        """记录一条安全事件（JSONL 追加写入，失败仅告警不抛出）。"""
        if "user_input" in details:
            details["user_input"] = _sanitize_user_input(details["user_input"])

        record: dict[str, Any] = {
            "timestamp": datetime.now(UTC).isoformat(),
            "event_type": event_type.value,
            "details": details,
        }

        # 附加 request_id（如已绑定到 structlog contextvars）
        try:
            import structlog.contextvars as cv

            bound = cv.get_contextvars()
            if "request_id" in bound:
                record["request_id"] = bound["request_id"]
        except Exception:
            pass

        with self._lock:
            try:
                _ensure_audit_dir()
                with self._audit_file.open("a", encoding="utf-8") as f:
                    f.write(json.dumps(record, ensure_ascii=False, default=str) + "\n")
            except OSError:
                self._logger.error("审计日志写入失败", event_type=event_type.value)

    # 便捷方法：按事件类型提供语义化接口

    def log_yolo_toggle(self, enabled: bool, **details: Any) -> None:
        """记录 YOLO 模式切换事件。"""
        self.log(AuditEventType.YOLO_MODE_TOGGLE, enabled=enabled, **details)

    def log_command_blocked(self, command: str, reason: str, **details: Any) -> None:
        """记录命令被拦截事件。"""
        self.log(
            AuditEventType.COMMAND_BLOCKED,
            user_input=command,
            reason=reason,
            **details,
        )

    def log_path_blocked(self, path: str, reason: str, **details: Any) -> None:
        """记录路径被拦截事件。"""
        self.log(
            AuditEventType.PATH_BLOCKED,
            user_input=path,
            reason=reason,
            **details,
        )

    def log_operation_approved(self, operation: str, **details: Any) -> None:
        """记录操作审批通过事件。"""
        self.log(AuditEventType.OPERATION_APPROVED, operation=operation, **details)

    def log_operation_rejected(self, operation: str, **details: Any) -> None:
        """记录操作审批拒绝事件。"""
        self.log(AuditEventType.OPERATION_REJECTED, operation=operation, **details)

    def log_ssrf_blocked(self, url: str, reason: str, **details: Any) -> None:
        """记录 SSRF 防护拦截事件。"""
        self.log(
            AuditEventType.SSRF_BLOCKED,
            user_input=url,
            reason=reason,
            **details,
        )


# 模块级审计日志单例
audit_logger = AuditLogger()


def log_audit(event_type: AuditEventType, **details: Any) -> None:
    """便捷函数：通过模块级单例记录安全事件。"""
    audit_logger.log(event_type, **details)


__all__ = [
    "AuditEventType",
    "AuditLogger",
    "audit_logger",
    "log_audit",
]
