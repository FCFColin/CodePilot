"""audit.py 补充测试——覆盖 None 输入、目录创建、request_id、OSError 和 log_audit。"""

from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import patch

from codepilot.audit import (
    AuditEventType,
    AuditLogger,
    _sanitize_user_input,
    audit_logger,
    log_audit,
)


class TestSanitizeUserInput:
    """覆盖 _sanitize_user_input 的 None / 短文本 / 截断分支。"""

    def test_none_returns_none(self) -> None:
        assert _sanitize_user_input(None) is None

    def test_short_text_passthrough(self) -> None:
        assert _sanitize_user_input("hello") == "hello"

    def test_long_text_truncated(self) -> None:
        long = "x" * 300
        result = _sanitize_user_input(long)
        assert result.endswith("...[truncated]")
        assert len(result) < len(long)


class TestEnsureAuditDir:
    """覆盖 _ensure_audit_dir 的 mkdir 分支。

    _ensure_audit_dir 操作模块级 _AUDIT_DIR，需 mock 使其指向 tmp_path。
    """

    def test_creates_dir_if_not_exists(self, tmp_path: Path) -> None:
        audit_file = tmp_path / "audit.jsonl"
        logger = AuditLogger(audit_file=audit_file)
        with patch("codepilot.audit._AUDIT_DIR", tmp_path):
            tmp_path.rmdir()  # 删除目录以确保 mkdir 路径被触发
            logger.log(AuditEventType.COMMAND_BLOCKED, user_input="test", reason="test")
        assert tmp_path.exists()
        assert audit_file.exists()

    def test_dir_already_exists(self, tmp_path: Path) -> None:
        audit_file = tmp_path / "audit.jsonl"
        logger = AuditLogger(audit_file=audit_file)
        with patch("codepilot.audit._AUDIT_DIR", tmp_path):
            logger.log(AuditEventType.PATH_BLOCKED, user_input="/etc", reason="blocked")
        assert audit_file.exists()


class TestRequestIdBinding:
    """覆盖 request_id 绑定分支（lines 96-103）。"""

    def test_request_id_attached(self, tmp_path: Path) -> None:
        import structlog.contextvars as cv

        audit_file = tmp_path / "audit.jsonl"
        logger = AuditLogger(audit_file=audit_file)

        cv.bind_contextvars(request_id="test-req-123")
        try:
            logger.log(AuditEventType.OPERATION_APPROVED, operation="shell_exec")
        finally:
            cv.clear_contextvars()

        data = json.loads(audit_file.read_text(encoding="utf-8").strip())
        assert data["request_id"] == "test-req-123"


class TestOSErrorHandling:
    """覆盖写入失败时的 OSError 分支（lines 110-111）。"""

    def test_write_failure_silent(self, tmp_path: Path) -> None:
        audit_file = tmp_path / "audit.jsonl"
        logger = AuditLogger(audit_file=audit_file)
        # 模拟 open 抛出 OSError
        with patch.object(Path, "open", side_effect=OSError("permission denied")):
            # 不应抛异常
            logger.log(AuditEventType.COMMAND_BLOCKED, user_input="rm", reason="test")


class TestLogAuditFunction:
    """覆盖模块级 log_audit 函数（line 152）。"""

    def test_log_audit_delegates_to_singleton(self, tmp_path: Path) -> None:
        with patch.object(audit_logger, "log") as mock_log:
            log_audit(AuditEventType.YOLO_MODE_TOGGLE, enabled=True)
            mock_log.assert_called_once_with(
                AuditEventType.YOLO_MODE_TOGGLE, enabled=True
            )


class TestConvenienceMethods:
    """覆盖便捷方法的完整调用链。"""

    def test_log_yolo_toggle(self, tmp_path: Path) -> None:
        audit_file = tmp_path / "audit.jsonl"
        logger = AuditLogger(audit_file=audit_file)
        logger.log_yolo_toggle(True, source="cli")
        data = json.loads(audit_file.read_text(encoding="utf-8").strip())
        assert data["event_type"] == "YOLO_MODE_TOGGLE"
        assert data["details"]["enabled"] is True

    def test_log_command_blocked(self, tmp_path: Path) -> None:
        audit_file = tmp_path / "audit.jsonl"
        logger = AuditLogger(audit_file=audit_file)
        logger.log_command_blocked("rm -rf /", "blacklisted")
        data = json.loads(audit_file.read_text(encoding="utf-8").strip())
        assert data["event_type"] == "COMMAND_BLOCKED"
        assert data["details"]["reason"] == "blacklisted"

    def test_log_path_blocked(self, tmp_path: Path) -> None:
        audit_file = tmp_path / "audit.jsonl"
        logger = AuditLogger(audit_file=audit_file)
        logger.log_path_blocked("/etc/passwd", "outside workspace")
        data = json.loads(audit_file.read_text(encoding="utf-8").strip())
        assert data["event_type"] == "PATH_BLOCKED"

    def test_log_operation_approved(self, tmp_path: Path) -> None:
        audit_file = tmp_path / "audit.jsonl"
        logger = AuditLogger(audit_file=audit_file)
        logger.log_operation_approved("shell_exec", command="ls")
        data = json.loads(audit_file.read_text(encoding="utf-8").strip())
        assert data["event_type"] == "OPERATION_APPROVED"

    def test_log_operation_rejected(self, tmp_path: Path) -> None:
        audit_file = tmp_path / "audit.jsonl"
        logger = AuditLogger(audit_file=audit_file)
        logger.log_operation_rejected("shell_exec", command="rm")
        data = json.loads(audit_file.read_text(encoding="utf-8").strip())
        assert data["event_type"] == "OPERATION_REJECTED"
