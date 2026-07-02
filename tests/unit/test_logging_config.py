from __future__ import annotations

import logging
from pathlib import Path

from codepilot.logging_config import (
    _add_request_id_from_contextvars,
    bind_request_id,
    clear_request_id,
    setup_logging,
)


class TestAddRequestId:
    def test_with_request_id_in_context(self) -> None:
        import structlog

        structlog.contextvars.bind_contextvars(request_id="abc-123")
        try:
            event = _add_request_id_from_contextvars(None, None, {"event": "test"})
            assert event["request_id"] == "abc-123"
        finally:
            structlog.contextvars.unbind_contextvars("request_id")

    def test_without_request_id(self) -> None:
        event = _add_request_id_from_contextvars(None, None, {"event": "test"})
        assert "request_id" not in event


class TestBindRequestId:
    def test_binds_given_id(self) -> None:
        rid = bind_request_id("custom-id")
        assert rid == "custom-id"
        from structlog.contextvars import get_contextvars

        assert get_contextvars().get("request_id") == "custom-id"
        clear_request_id()

    def test_generates_uuid_when_none(self) -> None:
        rid = bind_request_id()
        assert rid is not None
        assert len(rid) > 0
        clear_request_id()


class TestClearRequestId:
    def test_clears_bound_id(self) -> None:
        bind_request_id("test-id")
        clear_request_id()
        from structlog.contextvars import get_contextvars

        assert get_contextvars().get("request_id") is None


class TestSetupLogging:
    def test_setup_no_log_file(self) -> None:
        setup_logging(verbose=True, json_logs=False, log_file=None)

    def test_setup_verbose_console(self) -> None:
        setup_logging(verbose=True, json_logs=False)

    def test_setup_json_logs(self) -> None:
        setup_logging(verbose=False, json_logs=True)

    def test_setup_with_log_file(self, tmp_path: Path) -> None:
        log_file = str(tmp_path / "app.log")
        setup_logging(verbose=False, json_logs=True, log_file=log_file)
        logger = logging.getLogger()
        assert logger.level == logging.INFO
