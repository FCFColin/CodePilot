"""本地安全事件日志通道 AuditLogger。

记录安全相关的敏感操作（命令/路径拦截、操作审批、YOLO 模式切换），
以 JSON Lines 追加写入 ``~/.codepilot/audit.jsonl``，与主日志通道分离，
方便事后排查"做过什么危险操作"。

支持按大小（10MB）和按时间（每天）自动轮转，保留最近的备份文件。
"""

from __future__ import annotations

import contextlib
import json
import os
import shutil
import sqlite3
import threading
from datetime import UTC, date, datetime
from enum import StrEnum
from pathlib import Path
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from codepilot.db.manager import DatabaseManager

import structlog


class AuditEventType(StrEnum):
    """安全事件类型。"""

    YOLO_MODE_TOGGLE = "YOLO_MODE_TOGGLE"
    COMMAND_BLOCKED = "COMMAND_BLOCKED"
    PATH_BLOCKED = "PATH_BLOCKED"
    OPERATION_APPROVED = "OPERATION_APPROVED"
    OPERATION_REJECTED = "OPERATION_REJECTED"
    SSRF_BLOCKED = "SSRF_BLOCKED"
    LLM_CALL = "LLM_CALL"
    TOOL_EXECUTION = "TOOL_EXECUTION"
    AGENT_START = "AGENT_START"
    AGENT_END = "AGENT_END"
    CONFIG_CHANGE = "CONFIG_CHANGE"
    DRY_RUN = "DRY_RUN"


# 审计日志目录与文件路径（惰性初始化，避免模块导入时受 monkeypatch 影响）
_AUDIT_DIR: Path | None = None

# 日志轮转配置
_MAX_FILE_SIZE = 10 * 1024 * 1024  # 10MB
_MAX_BACKUP_FILES = 5  # 保留最近 5 个备份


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
        with contextlib.suppress(OSError):
            audit_dir.chmod(_DIR_PERMISSIONS)


def _rotation_suffix(audit_file: Path) -> str | None:
    """确定轮转后缀，无需轮转时返回 None。"""
    try:
        stat = audit_file.stat()
        mtime = datetime.fromtimestamp(stat.st_mtime, tz=UTC).date()
        if stat.st_size > _MAX_FILE_SIZE:
            return f".size.{mtime.isoformat()}"
        if mtime != date.today():
            return f".date.{mtime.isoformat()}"
        return None
    except OSError:
        return None


def _rotate_if_needed(audit_file: Path) -> None:
    """检查日志文件是否需要轮转（按大小或按时间），执行轮转。"""
    if not audit_file.exists():
        return

    suffix = _rotation_suffix(audit_file)
    if suffix is None:
        return

    try:
        backup_path = audit_file.with_name(audit_file.name + suffix)
        shutil.move(str(audit_file), str(backup_path))

        backup_files = sorted(
            p for p in audit_file.parent.glob(f"{audit_file.name}.*") if p != audit_file
        )
        for old_backup in backup_files[:-_MAX_BACKUP_FILES]:
            old_backup.unlink(missing_ok=True)
    except OSError:
        pass


class AuditLogger:
    """轻量本地安全事件日志记录器。

    支持两种写入模式：
    1. SQLite 模式（当 db 不为 None 时）：写入 audit_logs 表
    2. JSONL 模式（默认）：追加写入 audit.jsonl 文件
    写入失败不会中断业务流程。

    用法::

        from codepilot.audit import audit_logger, AuditEventType

        audit_logger.log(AuditEventType.COMMAND_BLOCKED,
                         user_input="rm -rf /", reason="blacklisted")
    """

    def __init__(
        self,
        audit_file: Path | None = None,
        db: DatabaseManager | None = None,
    ) -> None:
        self._audit_file: Path = audit_file or _get_audit_dir() / "audit.jsonl"
        self._db = db
        self._sync_conn: sqlite3.Connection | None = None
        if db is not None:
            self._sync_conn = db.get_sync_conn()
        self._lock = threading.Lock()
        self._logger = structlog.get_logger("audit")

    def set_db(self, db: DatabaseManager | None) -> None:
        self._db = db
        self._sync_conn = db.get_sync_conn()

    def log(self, event_type: AuditEventType, **details: Any) -> None:
        if "user_input" in details:
            details["user_input"] = _sanitize_user_input(details["user_input"])

        timestamp = datetime.now(UTC).isoformat()
        event_type_value = event_type.value

        user = details.pop("user", None)
        result = details.pop("result", None)
        error = details.pop("error", None)
        request_id = details.pop("request_id", None)
        session_id = details.pop("session_id", None)
        trace_id = details.pop("trace_id", None)

        details_json = json.dumps(details, ensure_ascii=False, default=str)

        if self._sync_conn is not None:
            with self._lock:
                try:
                    self._sync_conn.execute(
                        """INSERT INTO audit_logs
                           (timestamp, event_type, details, user, result, error,
                            request_id, session_id, trace_id)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                        (timestamp, event_type_value, details_json,
                         user, result, error,
                         request_id, session_id, trace_id),
                    )
                    self._sync_conn.commit()
                except Exception:
                    self._logger.error("审计日志写入失败", event_type=event_type_value)
                    # Fallback to JSONL on DB error
                    self._write_jsonl(timestamp, event_type_value, details_json,
                                      user, result, error,
                                      request_id, session_id, trace_id)
        else:
            self._write_jsonl(timestamp, event_type_value, details_json,
                              user, result, error,
                              request_id, session_id, trace_id)

    def _write_jsonl(
        self,
        timestamp: str,
        event_type: str,
        details: str,
        user: str | None = None,
        result: str | None = None,
        error: str | None = None,
        request_id: str | None = None,
        session_id: str | None = None,
        trace_id: str | None = None,
    ) -> None:
        record: dict[str, Any] = {
            "timestamp": timestamp,
            "event_type": event_type,
            "details": details,
        }
        for key, value in (
            ("user", user), ("result", result), ("error", error),
            ("request_id", request_id), ("session_id", session_id),
            ("trace_id", trace_id),
        ):
            if value is not None:
                record[key] = value

        try:
            import structlog.contextvars as cv
            bound = cv.get_contextvars()
            for key in ("request_id", "session_id", "trace_id"):
                if key in bound and key not in record:
                    record[key] = bound[key]
        except (KeyError, LookupError):
            pass

        with self._lock:
            try:
                _ensure_audit_dir()
                _rotate_if_needed(self._audit_file)
                with self._audit_file.open("a", encoding="utf-8") as f:
                    f.write(json.dumps(record, ensure_ascii=False, default=str) + "\n")
                    f.flush()
            except OSError:
                self._logger.error("JSONL 审计日志写入失败", event_type=event_type)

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

    def log_llm_call(
        self, model: str, input_tokens: int, output_tokens: int, **details: Any
    ) -> None:
        self.log(AuditEventType.LLM_CALL, model=model, input_tokens=input_tokens, output_tokens=output_tokens, **details)  # noqa: E501

    def log_tool_execution(
        self, tool_name: str, duration_ms: float, success: bool, **details: Any
    ) -> None:
        self.log(AuditEventType.TOOL_EXECUTION, tool_name=tool_name, duration_ms=duration_ms, success=success, **details)  # noqa: E501

    def log_agent_start(self, session_id: str | None = None, **details: Any) -> None:
        self.log(AuditEventType.AGENT_START, session_id=session_id, **details)

    def log_agent_end(
        self, session_id: str | None = None, status: str = "success", **details: Any
    ) -> None:
        self.log(AuditEventType.AGENT_END, session_id=session_id, status=status, **details)  # noqa: E501

    def log_config_change(self, key: str, **details: Any) -> None:
        self.log(AuditEventType.CONFIG_CHANGE, key=key, **details)

    def log_dry_run(self, **details: Any) -> None:
        self.log(AuditEventType.DRY_RUN, **details)


# 模块级审计日志单例
audit_logger = AuditLogger()


def log_audit(event_type: AuditEventType | str, **details: Any) -> None:
    """便捷函数，委托给模块级单例。"""
    audit_logger.log(event_type, **details)


__all__ = [
    "AuditEventType",
    "AuditLogger",
    "audit_logger",
    "log_audit",
]
