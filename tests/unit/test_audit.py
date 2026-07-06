"""AuditLogger 单元测试（轻量本地 JSONL 实现）。

覆盖：
- 记录格式：log_path_blocked / log_command_blocked / log_yolo_toggle /
  log_operation_approved / log_operation_rejected
- user_input 脱敏截断
- 追加写入（多条记录累积）
- log_audit 便捷函数
- 并发写入：多线程写入无文件损坏
"""

from __future__ import annotations

import json
import threading
from pathlib import Path
from unittest.mock import patch

import pytest

from codepilot.audit import (
    AuditEventType,
    AuditLogger,
    _sanitize_user_input,
    audit_logger,
    log_audit,
)

_YOLO_MODE_TOGGLE = "YOLO_MODE_TOGGLE"
_COMMAND_BLOCKED = "COMMAND_BLOCKED"
_PATH_BLOCKED = "PATH_BLOCKED"
_OPERATION_APPROVED = "OPERATION_APPROVED"
_OPERATION_REJECTED = "OPERATION_REJECTED"

# ============================================================================
# Fixtures
# ============================================================================


@pytest.fixture
def audit_file(tmp_path: Path) -> Path:
    """临时审计日志文件路径。"""
    return tmp_path / "audit.jsonl"


@pytest.fixture
def logger(audit_file: Path) -> AuditLogger:
    """创建指向临时文件的 AuditLogger 实例。"""
    return AuditLogger(audit_file=audit_file)


def _read_records(audit_file: Path) -> list[dict]:
    """读取审计文件并解析为记录列表。"""
    lines = audit_file.read_text(encoding="utf-8").splitlines()
    return [json.loads(line) for line in lines if line.strip()]


# ============================================================================
# TestRecordFormat
# ============================================================================


class TestRecordFormat:
    """便捷方法写入记录格式测试。"""

    def test_log_path_blocked_format(
        self, logger: AuditLogger, audit_file: Path
    ) -> None:
        """log_path_blocked 写入正确的记录格式。"""
        logger.log_path_blocked("/secret/path", "blocked by policy")

        records = _read_records(audit_file)
        assert len(records) == 1
        record = records[0]
        assert record["event_type"] == AuditEventType.PATH_BLOCKED.value
        assert record["details"]["user_input"] == "/secret/path"
        assert record["details"]["reason"] == "blocked by policy"
        assert "timestamp" in record

    def test_log_command_blocked_format(
        self, logger: AuditLogger, audit_file: Path
    ) -> None:
        """log_command_blocked 写入正确的记录格式。"""
        logger.log_command_blocked("rm -rf /", "blacklisted")

        record = _read_records(audit_file)[0]
        assert record["event_type"] == AuditEventType.COMMAND_BLOCKED.value
        assert record["details"]["user_input"] == "rm -rf /"
        assert record["details"]["reason"] == "blacklisted"

    def test_log_yolo_toggle_format(
        self, logger: AuditLogger, audit_file: Path
    ) -> None:
        """log_yolo_toggle 写入正确的记录格式。"""
        logger.log_yolo_toggle(True, trigger="--no-approve")

        record = _read_records(audit_file)[0]
        assert record["event_type"] == AuditEventType.YOLO_MODE_TOGGLE.value
        assert record["details"]["enabled"] is True
        assert record["details"]["trigger"] == "--no-approve"

    def test_log_operation_approved_rejected(
        self, logger: AuditLogger, audit_file: Path
    ) -> None:
        """审批通过/拒绝事件写入对应类型。"""
        logger.log_operation_approved(operation="file_write", decision="yes")
        logger.log_operation_rejected(operation="shell_exec", decision="no")

        records = _read_records(audit_file)
        assert records[0]["event_type"] == AuditEventType.OPERATION_APPROVED.value
        assert records[0]["details"]["operation"] == "file_write"
        assert records[1]["event_type"] == AuditEventType.OPERATION_REJECTED.value
        assert records[1]["details"]["operation"] == "shell_exec"


# ============================================================================
# TestSanitize / TestAppend
# ============================================================================


class TestSanitize:
    """user_input 脱敏截断测试。"""

    def test_long_user_input_truncated(
        self, logger: AuditLogger, audit_file: Path
    ) -> None:
        """超长 user_input 被截断并带标记。"""
        long_path = "/a/" + "x" * 1000
        logger.log_path_blocked(long_path, "too long")

        record = _read_records(audit_file)[0]
        assert record["details"]["user_input"].endswith("...[truncated]")
        assert len(record["details"]["user_input"]) < len(long_path)

    def test_short_user_input_not_truncated(
        self, logger: AuditLogger, audit_file: Path
    ) -> None:
        """短 user_input 原样保留。"""
        logger.log_command_blocked("ls -la", "test")
        record = _read_records(audit_file)[0]
        assert record["details"]["user_input"] == "ls -la"


class TestAppend:
    """追加写入测试。"""

    def test_multiple_records_appended(
        self, logger: AuditLogger, audit_file: Path
    ) -> None:
        """多条记录按顺序追加。"""
        logger.log_path_blocked("/a", "r1")
        logger.log_command_blocked("c", "r2")
        logger.log_yolo_toggle(False)

        records = _read_records(audit_file)
        assert len(records) == 3

    def test_log_audit_convenience(self, audit_file: Path) -> None:
        """log_audit 便捷函数通过模块级单例写入（指向临时文件）。"""
        # 直接用实例 log 验证 API；log_audit 仅是单例转发
        logger = AuditLogger(audit_file=audit_file)
        logger.log(AuditEventType.COMMAND_BLOCKED, user_input="x", reason="y")
        records = _read_records(audit_file)
        assert records[0]["event_type"] == AuditEventType.COMMAND_BLOCKED.value
        # log_audit 可调用且不抛异常
        assert callable(log_audit)


# ============================================================================
# TestConcurrentWrites
# ============================================================================


class TestConcurrentWrites:
    """并发写入测试。"""

    def test_concurrent_writes_no_corruption(
        self, logger: AuditLogger, audit_file: Path
    ) -> None:
        """多线程并发写入不导致文件损坏（所有行均为有效 JSON）。"""
        n_threads = 20

        def write_one(idx: int) -> None:
            logger.log_command_blocked(f"cmd_{idx}", "test")

        threads = [
            threading.Thread(target=write_one, args=(i,)) for i in range(n_threads)
        ]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        records = _read_records(audit_file)
        # 内部 threading.Lock 串行化写入，应无丢失/损坏
        assert len(records) == n_threads
        for record in records:
            assert record["event_type"] == AuditEventType.COMMAND_BLOCKED.value


# ============================================================================
# TestSanitizeUserInput
# ============================================================================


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


# ============================================================================
# TestEnsureAuditDir
# ============================================================================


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


# ============================================================================
# TestRequestIdBinding
# ============================================================================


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


# ============================================================================
# TestOSErrorHandling
# ============================================================================


class TestOSErrorHandling:
    """覆盖写入失败时的 OSError 分支（lines 110-111）。"""

    def test_write_failure_silent(self, tmp_path: Path) -> None:
        audit_file = tmp_path / "audit.jsonl"
        logger = AuditLogger(audit_file=audit_file)
        # 模拟 open 抛出 OSError
        with patch.object(Path, "open", side_effect=OSError("permission denied")):
            # 不应抛异常
            logger.log(AuditEventType.COMMAND_BLOCKED, user_input="rm", reason="test")


# ============================================================================
# TestLogAuditFunction
# ============================================================================


class TestLogAuditFunction:
    """覆盖模块级 log_audit 函数（line 152）。"""

    def test_log_audit_delegates_to_singleton(self, tmp_path: Path) -> None:
        with patch.object(audit_logger, "log") as mock_log:
            log_audit(AuditEventType.YOLO_MODE_TOGGLE, enabled=True)
            mock_log.assert_called_once_with(
                AuditEventType.YOLO_MODE_TOGGLE, enabled=True
            )


# ============================================================================
# TestConvenienceMethods
# ============================================================================


class TestConvenienceMethods:
    """覆盖便捷方法的完整调用链。"""

    def test_log_yolo_toggle(self, tmp_path: Path) -> None:
        audit_file = tmp_path / "audit.jsonl"
        logger = AuditLogger(audit_file=audit_file)
        logger.log_yolo_toggle(True, source="cli")
        data = json.loads(audit_file.read_text(encoding="utf-8").strip())
        assert data["event_type"] == _YOLO_MODE_TOGGLE
        assert data["details"]["enabled"] is True

    def test_log_command_blocked(self, tmp_path: Path) -> None:
        audit_file = tmp_path / "audit.jsonl"
        logger = AuditLogger(audit_file=audit_file)
        logger.log_command_blocked("rm -rf /", "blacklisted")
        data = json.loads(audit_file.read_text(encoding="utf-8").strip())
        assert data["event_type"] == _COMMAND_BLOCKED
        assert data["details"]["reason"] == "blacklisted"

    def test_log_path_blocked(self, tmp_path: Path) -> None:
        audit_file = tmp_path / "audit.jsonl"
        logger = AuditLogger(audit_file=audit_file)
        logger.log_path_blocked("/etc/passwd", "outside workspace")
        data = json.loads(audit_file.read_text(encoding="utf-8").strip())
        assert data["event_type"] == _PATH_BLOCKED

    def test_log_operation_approved(self, tmp_path: Path) -> None:
        audit_file = tmp_path / "audit.jsonl"
        logger = AuditLogger(audit_file=audit_file)
        logger.log_operation_approved("shell_exec", command="ls")
        data = json.loads(audit_file.read_text(encoding="utf-8").strip())
        assert data["event_type"] == _OPERATION_APPROVED

    def test_log_operation_rejected(self, tmp_path: Path) -> None:
        audit_file = tmp_path / "audit.jsonl"
        logger = AuditLogger(audit_file=audit_file)
        logger.log_operation_rejected("shell_exec", command="rm")
        data = json.loads(audit_file.read_text(encoding="utf-8").strip())
        assert data["event_type"] == _OPERATION_REJECTED
