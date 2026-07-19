"""Tests for JSON-RPC 2.0 protocol serialization/deserialization."""

from __future__ import annotations

from codepilot.protocol import (
    JsonRpcError,
    JsonRpcNotification,
    JsonRpcRequest,
    JsonRpcResponse,
    parse_message,
)


def test_request_round_trip() -> None:
    req = JsonRpcRequest(id=1, method="session/new", params={"model": "gpt-4o"})
    d = req.to_dict()
    assert d == {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "session/new",
        "params": {"model": "gpt-4o"},
    }
    assert JsonRpcRequest.from_dict(d) == req


def test_request_from_dict_defaults_jsonrpc() -> None:
    req = JsonRpcRequest.from_dict({"id": 7, "method": "ping", "params": {}})
    assert req.jsonrpc == "2.0"
    assert req.id == 7


def test_response_round_trip_success() -> None:
    resp = JsonRpcResponse(id=2, result={"ok": True})
    d = resp.to_dict()
    assert "result" in d and "error" not in d
    assert resp.is_error() is False
    assert JsonRpcResponse.from_dict(d) == resp


def test_response_round_trip_error() -> None:
    err = JsonRpcError(code=-32601, message="method not found", data={"k": 1})
    resp = JsonRpcResponse(id=3, result=None, error=err)
    d = resp.to_dict()
    assert "error" in d and "result" not in d
    assert resp.is_error() is True
    parsed = JsonRpcResponse.from_dict(d)
    assert parsed.error is not None
    assert parsed.error.code == -32601
    assert parsed.error.data == {"k": 1}


def test_error_to_dict_omits_data_when_none() -> None:
    err = JsonRpcError(code=1, message="boom")
    assert "data" not in err.to_dict()


def test_notification_round_trip() -> None:
    n = JsonRpcNotification(method="agent/event", params={"kind": "done"})
    d = n.to_dict()
    assert d == {
        "jsonrpc": "2.0",
        "method": "agent/event",
        "params": {"kind": "done"},
    }
    assert JsonRpcNotification.from_dict(d) == n
    assert "id" not in d


def test_notification_default_params() -> None:
    n = JsonRpcNotification(method="ping")
    assert n.params == {}
    assert "params" in n.to_dict()


def test_parse_message_dispatches_request() -> None:
    msg = parse_message({"jsonrpc": "2.0", "id": 5, "method": "m", "params": {}})
    assert isinstance(msg, JsonRpcRequest)
    assert msg.id == 5


def test_parse_message_dispatches_notification() -> None:
    msg = parse_message({"jsonrpc": "2.0", "method": "m", "params": {}})
    assert isinstance(msg, JsonRpcNotification)


def test_parse_message_dispatches_response() -> None:
    msg = parse_message({"jsonrpc": "2.0", "id": 9, "result": {"x": 1}})
    assert isinstance(msg, JsonRpcResponse)
    assert msg.result == {"x": 1}


def test_parse_message_dispatches_error_response() -> None:
    msg = parse_message(
        {"jsonrpc": "2.0", "id": 9, "error": {"code": -1, "message": "bad"}}
    )
    assert isinstance(msg, JsonRpcResponse)
    assert msg.is_error()
