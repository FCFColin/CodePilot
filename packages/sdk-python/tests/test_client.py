"""Tests for the synchronous CodePilotClient (subprocess mocked)."""

from __future__ import annotations

import json
from collections import deque
from typing import Any
from unittest.mock import patch

import pytest

from codepilot import CodePilotClient
from codepilot.exceptions import (
    CodePilotNotStartedError,
    CodePilotRequestError,
)


# --------------------------------------------------------------------------- #
# Fakes
# --------------------------------------------------------------------------- #


class FakeStream:
    def __init__(self, lines: list[str] | None = None) -> None:
        self.lines: deque[str] = deque(lines or [])
        self.written: list[str] = []

    def readline(self) -> str:
        if self.lines:
            return self.lines.popleft()
        return ""

    def write(self, data: str) -> int:
        self.written.append(data)
        return len(data)

    def flush(self) -> None:
        pass


class FakeProcess:
    def __init__(self, response_lines: list[str] | None = None) -> None:
        self.stdin = FakeStream()
        self.stdout = FakeStream(response_lines)
        self.stderr = FakeStream()
        self._returncode: int | None = None

    def poll(self) -> int | None:
        return self._returncode

    def terminate(self) -> None:
        self._returncode = 0

    def kill(self) -> None:
        self._returncode = -9

    def wait(self, timeout: float | None = None) -> int:
        return self._returncode if self._returncode is not None else 0


def _resp_line(req_id: int, result: Any) -> str:
    return json.dumps({"jsonrpc": "2.0", "id": req_id, "result": result})


def _err_line(req_id: int, code: int, message: str) -> str:
    return json.dumps(
        {"jsonrpc": "2.0", "id": req_id, "error": {"code": code, "message": message}}
    )


def _notif_line(method: str, params: dict) -> str:
    return json.dumps({"jsonrpc": "2.0", "method": method, "params": params})


def _start_client(fake: FakeProcess) -> CodePilotClient:
    """Patch Popen just for start(), then release the patch."""
    with patch("codepilot.client.subprocess.Popen", return_value=fake):
        client = CodePilotClient(binary_path="/fake/codepilot")
        client.start()
    return client


def _last_written(fake: FakeProcess) -> dict:
    return json.loads(fake.stdin.written[-1].strip())


# --------------------------------------------------------------------------- #
# Lifecycle
# --------------------------------------------------------------------------- #


def test_start_spawns_binary_with_rpc_args() -> None:
    fake = FakeProcess([])
    with patch("codepilot.client.subprocess.Popen", return_value=fake) as popen:
        CodePilotClient(binary_path="/fake/codepilot").start()
    cmd = popen.call_args.args[0]
    assert cmd[0] == "/fake/codepilot"
    assert cmd[1:] == ["rpc", "--stdio"]


def test_start_uses_custom_rpc_args() -> None:
    fake = FakeProcess([])
    with patch("codepilot.client.subprocess.Popen", return_value=fake) as popen:
        CodePilotClient(binary_path="/fake/codepilot", rpc_args=["serve"]).start()
    assert popen.call_args.args[0] == ["/fake/codepilot", "serve"]


def test_context_manager_starts_and_stops() -> None:
    fake = FakeProcess([])
    with patch("codepilot.client.subprocess.Popen", return_value=fake):
        with CodePilotClient(binary_path="/fake/codepilot") as client:
            assert client._transport is not None
    # stop() terminated the process.
    assert fake._returncode == 0


def test_not_started_raises() -> None:
    client = CodePilotClient(binary_path="/fake/codepilot")
    with pytest.raises(CodePilotNotStartedError):
        client.new_session()


# --------------------------------------------------------------------------- #
# Sessions & messaging
# --------------------------------------------------------------------------- #


def test_new_session() -> None:
    fake = FakeProcess(
        [_resp_line(1, {"id": "s1", "created_at": "2026-07-09T10:00:00", "model": "gpt-4o"})]
    )
    client = _start_client(fake)

    session = client.new_session(model="gpt-4o")

    assert session.id == "s1"
    assert session.model == "gpt-4o"
    sent = _last_written(fake)
    assert sent["method"] == "session/new"
    assert sent["params"] == {"model": "gpt-4o"}


def test_send_message() -> None:
    payload = {
        "session_id": "s1",
        "text": "Hello back",
        "tool_calls": [
            {"id": "t1", "name": "bash", "args": {"cmd": "ls"}, "result": "a\nb"}
        ],
        "finish_reason": "stop",
    }
    fake = FakeProcess([_resp_line(1, payload)])
    client = _start_client(fake)

    resp = client.send_message("s1", "Hello")

    assert resp.session_id == "s1"
    assert resp.text == "Hello back"
    assert resp.finish_reason == "stop"
    assert len(resp.tool_calls) == 1
    assert resp.tool_calls[0].name == "bash"
    assert resp.tool_calls[0].args == {"cmd": "ls"}
    sent = _last_written(fake)
    assert sent["method"] == "session/send"
    assert sent["params"]["message"] == "Hello"
    assert sent["params"]["session_id"] == "s1"


def test_cancel_sends_notification() -> None:
    fake = FakeProcess([])  # notifications expect no response
    client = _start_client(fake)

    client.cancel("s1")

    sent = _last_written(fake)
    assert sent["method"] == "session/cancel"
    assert sent["params"] == {"session_id": "s1"}
    assert "id" not in sent


def test_list_sessions() -> None:
    fake = FakeProcess(
        [
            _resp_line(
                1,
                [
                    {"id": "s1", "created_at": "2026-07-09T10:00:00"},
                    {"id": "s2", "created_at": "2026-07-09T11:00:00", "title": "T"},
                ],
            )
        ]
    )
    client = _start_client(fake)

    sessions = client.list_sessions()

    assert len(sessions) == 2
    assert sessions[0].id == "s1"
    assert sessions[1].title == "T"
    assert _last_written(fake)["method"] == "session/list"


def test_get_session() -> None:
    fake = FakeProcess(
        [_resp_line(1, {"id": "s1", "created_at": "2026-07-09T10:00:00", "title": "My"})]
    )
    client = _start_client(fake)

    session = client.get_session("s1")

    assert session is not None
    assert session.title == "My"
    assert _last_written(fake)["method"] == "session/get"


def test_get_session_returns_none_when_missing() -> None:
    fake = FakeProcess([_resp_line(1, None)])
    client = _start_client(fake)

    assert client.get_session("missing") is None


def test_delete_session() -> None:
    fake = FakeProcess([_resp_line(1, {})])
    client = _start_client(fake)

    client.delete_session("s1")

    assert _last_written(fake)["method"] == "session/delete"


def test_stream_message_yields_events() -> None:
    fake = FakeProcess(
        [
            _notif_line("agent/event", {"kind": "text_delta", "data": {"text": "Hi"}}),
            _notif_line("agent/event", {"kind": "tool_call_start", "data": {"id": "t1"}}),
            _notif_line("agent/event", {"kind": "done", "data": {}}),
        ]
    )
    client = _start_client(fake)

    events = list(client.stream_message("s1", "Hello"))

    assert [e.kind for e in events] == ["text_delta", "tool_call_start", "done"]
    assert events[0].data == {"text": "Hi"}
    # The first thing written must be the stream notification.
    first = json.loads(fake.stdin.written[0].strip())
    assert first["method"] == "session/stream"
    assert first["params"]["session_id"] == "s1"


def test_request_error_raises() -> None:
    fake = FakeProcess([_err_line(1, -32601, "method not found")])
    client = _start_client(fake)

    with pytest.raises(CodePilotRequestError) as exc_info:
        client.new_session()

    assert exc_info.value.code == -32601
