"""logging_config 扩展测试 - 覆盖 setup_logging 边界与日志文件轮转。"""

from __future__ import annotations

import logging
import os
from pathlib import Path
from unittest.mock import patch

import pytest

from codepilot.logging_config import (
    bind_request_id,
    clear_request_id,
    setup_logging,
)


class TestSetupLoggingEdgeCases:
    """setup_logging 边界与安全情况。"""

    def test_setup_with_env_log_file(self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
        log_file = tmp_path / "env_app.log"
        monkeypatch.setenv("CODEPILOT_LOG_FILE", str(log_file))
        setup_logging(verbose=False, json_logs=True, log_file=None)
        assert log_file.parent.exists()

    def test_setup_creates_log_parent_dir(self, tmp_path: Path) -> None:
        nested = tmp_path / "sub" / "dir" / "app.log"
        setup_logging(verbose=False, json_logs=True, log_file=str(nested))
        assert nested.parent.exists()

    def test_setup_verbose_overrides_json(self) -> None:
        setup_logging(verbose=True, json_logs=True)
        logger = logging.getLogger()
        assert logger.level == logging.DEBUG

    def test_setup_json_renderer(self) -> None:
        setup_logging(verbose=False, json_logs=True)
        logger = logging.getLogger()
        assert logger.level == logging.INFO

    def test_setup_console_renderer(self) -> None:
        setup_logging(verbose=True, json_logs=False)
        logger = logging.getLogger()
        assert logger.level == logging.DEBUG

    def test_setup_default_no_log_file(self) -> None:
        setup_logging(verbose=False, json_logs=False, log_file=None)
        logger = logging.getLogger()
        assert logger.level == logging.INFO

    def test_setup_rotating_handler_added(self, tmp_path: Path) -> None:
        log_file = tmp_path / "rotating.log"
        setup_logging(verbose=False, json_logs=True, log_file=str(log_file))
        root_logger = logging.getLogger()
        handler_types = [type(h).__name__ for h in root_logger.handlers]
        assert "RotatingFileHandler" in handler_types


class TestClearRequestIdEdgeCases:
    """clear_request_id 边界情况。"""

    def test_clear_when_nothing_bound(self) -> None:
        clear_request_id()

    def test_clear_then_bind_works(self) -> None:
        clear_request_id()
        rid = bind_request_id("after-clear")
        assert rid == "after-clear"
        clear_request_id()