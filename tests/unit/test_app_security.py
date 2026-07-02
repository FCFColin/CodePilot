"""安全相关单元测试。

覆盖：--no-approve 审计日志、YOLO 模式审计记录。
使用 mock 隔离 provider 网络调用，tmp_path 隔离文件系统。
"""

from __future__ import annotations

import os
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest
from conftest import _make_config

from codepilot.app import App


# ============================================================================
# 辅助函数
# ============================================================================


@pytest.fixture(autouse=True)
def _autouse_clear_codepilot_env(monkeypatch: pytest.MonkeyPatch) -> None:
    """自动清除所有 CODEPILOT_ 前缀的环境变量，避免测试间污染。"""
    for key in list(os.environ.keys()):
        if key.startswith("CODEPILOT_"):
            monkeypatch.delenv(key, raising=False)


# ============================================================================
# TestNoApproveAuditLog
# ============================================================================


class TestNoApproveAuditLog:
    """--no-approve 标志触发 audit_logger.log_yolo_toggle 测试。"""

    def test_no_approve_triggers_audit_log(self, tmp_path: Path) -> None:
        """require_approval_for 为空时触发 audit_logger.log_yolo_toggle。"""
        config = _make_config(tmp_path)
        config.security.require_approval_for = []

        with patch("codepilot.audit.audit_logger.log_yolo_toggle") as mock_log:
            App(config)

        mock_log.assert_called_once_with(enabled=True, trigger="--no-approve")

    def test_approve_enabled_does_not_trigger_audit_log(self, tmp_path: Path) -> None:
        """require_approval_for 非空时不触发 audit_logger.log_yolo_toggle。"""
        config = _make_config(tmp_path)
        config.security.require_approval_for = ["file_write", "file_edit"]

        with patch("codepilot.audit.audit_logger.log_yolo_toggle") as mock_log:
            App(config)

        mock_log.assert_not_called()

    def test_no_approve_with_empty_list_triggers_audit(self, tmp_path: Path) -> None:
        """require_approval_for 为空列表（非默认）时触发审计。"""
        config = _make_config(tmp_path)
        config.security.require_approval_for = []

        with patch("codepilot.audit.audit_logger.log_yolo_toggle") as mock_log:
            app = App(config)

        mock_log.assert_called_once_with(enabled=True, trigger="--no-approve")
        # require_approval_for 为空说明 YOLO 模式已通过命令行启用
        assert app.approval.require_approval_for == set()
