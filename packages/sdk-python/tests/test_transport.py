"""Tests for the stdio transport and NDJSON utilities."""

from __future__ import annotations

import json
import shutil
from collections import deque
from datetime import datetime

import pytest

from codepilot.exceptions import (
    CodePilotBinaryNotFoundError,
    CodePilotConnectionError,
)
from codepilot.transport import StdioTransport
from codepilot.utils import (
    ensure_binary_installed,
    find_codepilot_binary,
    parse_ndjson_line,
    serialize_ndjson,
)


# --------------------------------------------------------------------------- #
# Fakes
# --------------------------------------------------------------------------- #


class FakeStream:
    """A minimal text stream capturing writes / feeding queued reads."""

    def __init__(self, lines: list[str] | None = None) -> None:
        self.lines: deque[str] = deque(lines or [])
        self.written: list[str] = []

    def readline(self) -> str:
        if self.lines:
            return self.lines.popleft()
        return ""  # EOF

    def write(self, data: str) -> int:
        self.written.append(data)
        return len(data)

    def flush(self) -> None:
        pass


class FakeProcess:
    """Stand-in for subprocess.Popen used by StdioTransport."""

    def __init__(self, response_lines: list[str] | None = None) -> None:
        self.stdin = FakeStream()
        self.stdout = FakeStream(response_lines)
        self.stderr = FakeStream()
        self._returncode: int | None = None  # None == alive

    def poll(self) -> int | None:
        return self._returncode

    def terminate(self) -> None:
        self._returncode = 0

    def kill(self) -> None:
        self._returncode = -9

    def wait(self, timeout: float | None = None) -> int:
        return self._returncode if self._returncode is not None else 0


def _resp_line(req_id: int, result: object) -> str:
    return json.dumps({"jsonrpc": "2.0", "id": req_id, "result": result})


def _err_line(req_id: int, code: int, message: str) -> str:
    return json.dumps(
        {"jsonrpc": "2.0", "id": req_id, "error": {"code": code, "message": message}}
    )


def _notif_line(method: str, params: dict) -> str:
    return json.dumps({"jsonrpc": "2.0", "method": method, "params": params})


# --------------------------------------------------------------------------- #
# NDJSON utils
# --------------------------------------------------------------------------- #


def test_parse_ndjson_line_valid() -> None:
    assert parse_ndjson_line('  {"a": 1}\n') == {"a": 1}


def test_parse_ndjson_line_empty_raises() -> None:
    with pytest.raises(ValueError):
        parse_ndjson_line("   \n")


def test_serialize_ndjson_is_compact_no_newline() -> None:
    s = serialize_ndjson({"a": 1, "b": 2})
    assert s == '{"a":1,"b":2}'
    assert "\n" not in s


def test_serialize_ndjson_handles_datetime() -> None:
    dt = datetime(2026, 7, 9, 10, 0, 0)
    s = serialize_ndjson({"t": dt})
    assert "2026-07-09T10:00:00" in s


# --------------------------------------------------------------------------- #
# Binary discovery
# --------------------------------------------------------------------------- #


def test_find_binary_via_env(tmp_path, monkeypatch) -> None:
    binary = tmp_path / "codepilot"
    binary.write_text("#!/bin/sh\n")
    monkeypatch.setenv("CODEPILOT_BINARY", str(binary))
    monkeypatch.setattr(shutil, "which", lambda name: None)
    assert find_codepilot_binary() == str(binary)


def test_ensure_binary_installed_raises_when_missing(monkeypatch) -> None:
    monkeypatch.delenv("CODEPILOT_BINARY", raising=False)
    monkeypatch.setattr(shutil, "which", lambda name: None)
    with pytest.raises(CodePilotBinaryNotFoundError):
        ensure_binary_installed()


# --------------------------------------------------------------------------- #
# StdioTransport
# --------------------------------------------------------------------------- #


def test_send_request_matches_id_and_returns_result() -> None:
    fake = FakeProcess(response_lines=[_resp_line(1, {"session_id": "s1"})])
    transport = StdioTransport(fake)

    resp = transport.send_request("session/new", {"model": "gpt-4o"})

    assert resp.id == 1
    assert resp.result == {"session_id": "s1"}
    sent = json.loads(fake.stdin.written[-1].strip())
    assert sent["method"] == "session/new"
    assert sent["params"] == {"model": "gpt-4o"}


def test_send_request_raises_on_error_response() -> None:
    from codepilot.exceptions import CodePilotRequestError

    fake = FakeProcess(response_lines=[_err_line(1, -32601, "not found")])
    transport = StdioTransport(fake)

    with pytest.raises(CodePilotRequestError) as exc_info:
        transport.send_request("session/new", {})

    assert exc_info.value.code == -32601
    assert "not found" in exc_info.value.message


def test_send_notification_writes_without_id() -> None:
    fake = FakeProcess()
    transport = StdioTransport(fake)

    transport.send_notification("session/cancel", {"session_id": "s1"})

    sent = json.loads(fake.stdin.written[-1].strip())
    assert sent["method"] == "session/cancel"
    assert "id" not in sent


def test_read_notification_buffers_interleaved() -> None:
    # A notification arrives before the matching response while waiting.
    fake = FakeProcess(
        response_lines=[
            _notif_line("agent/event", {"kind": "text_delta"}),
            _resp_line(1, {"ok": True}),
        ]
    )
    transport = StdioTransport(fake)

    transport.send_request("session/send", {})  # buffers the notification

    notif = transport.read_notification()
    assert notif is not None
    assert notif.method == "agent/event"
    assert notif.params == {"kind": "text_delta"}


def test_read_notification_returns_none_on_eof() -> None:
    fake = FakeProcess(response_lines=[])  # immediate EOF
    transport = StdioTransport(fake)

    assert transport.read_notification() is None


def test_send_request_raises_when_process_dead() -> None:
    fake = FakeProcess()
    fake._returncode = 1  # process exited
    transport = StdioTransport(fake)

    with pytest.raises(CodePilotConnectionError):
        transport.send_request("session/new", {})


def test_is_alive_reflects_poll() -> None:
    fake = FakeProcess()
    transport = StdioTransport(fake)
    assert transport.is_alive is True
    fake._returncode = 0
    assert transport.is_alive is False
