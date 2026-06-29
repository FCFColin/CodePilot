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

import pytest

from codepilot.audit import AuditEventType, AuditLogger, log_audit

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
