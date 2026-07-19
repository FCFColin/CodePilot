"""JSON-RPC 2.0 protocol types.

Wire format is NDJSON (one JSON object per line) over stdio. Each request
expects a matching response identified by ``id``; notifications carry no
``id`` and expect no response.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any


@dataclass
class JsonRpcError:
    """JSON-RPC error object (section 5.1 of the spec)."""

    code: int
    message: str
    data: Any | None = None

    def to_dict(self) -> dict:
        out: dict = {"code": self.code, "message": self.message}
        if self.data is not None:
            out["data"] = self.data
        return out

    @classmethod
    def from_dict(cls, data: dict) -> JsonRpcError:
        return cls(
            code=data["code"],
            message=data["message"],
            data=data.get("data"),
        )


@dataclass
class JsonRpcRequest:
    """A request awaiting a response (carries an ``id``)."""

    id: int
    method: str
    params: dict
    jsonrpc: str = "2.0"

    def to_dict(self) -> dict:
        return {
            "jsonrpc": self.jsonrpc,
            "id": self.id,
            "method": self.method,
            "params": self.params,
        }

    @classmethod
    def from_dict(cls, data: dict) -> JsonRpcRequest:
        return cls(
            id=data["id"],
            method=data["method"],
            params=data.get("params", {}),
            jsonrpc=data.get("jsonrpc", "2.0"),
        )


@dataclass
class JsonRpcResponse:
    """A response to a ``JsonRpcRequest``. Either ``result`` or ``error``."""

    id: int
    result: Any = None
    error: JsonRpcError | None = None
    jsonrpc: str = "2.0"

    def to_dict(self) -> dict:
        out: dict = {"jsonrpc": self.jsonrpc, "id": self.id}
        if self.error is not None:
            out["error"] = self.error.to_dict()
        else:
            out["result"] = self.result
        return out

    @classmethod
    def from_dict(cls, data: dict) -> JsonRpcResponse:
        error = data.get("error")
        return cls(
            id=data["id"],
            result=data.get("result"),
            error=JsonRpcError.from_dict(error) if error is not None else None,
            jsonrpc=data.get("jsonrpc", "2.0"),
        )

    def is_error(self) -> bool:
        return self.error is not None


@dataclass
class JsonRpcNotification:
    """A one-way notification (no ``id``, no response expected)."""

    method: str
    params: dict = field(default_factory=dict)
    jsonrpc: str = "2.0"

    def to_dict(self) -> dict:
        return {
            "jsonrpc": self.jsonrpc,
            "method": self.method,
            "params": self.params,
        }

    @classmethod
    def from_dict(cls, data: dict) -> JsonRpcNotification:
        return cls(
            method=data["method"],
            params=data.get("params", {}),
            jsonrpc=data.get("jsonrpc", "2.0"),
        )


def parse_message(data: dict) -> JsonRpcRequest | JsonRpcResponse | JsonRpcNotification:
    """Dispatch a decoded JSON object to the appropriate message type.

    - has ``method`` + ``id`` -> request
    - has ``method`` (no ``id``) -> notification
    - has ``result`` or ``error`` -> response
    """
    if "method" in data:
        if "id" in data:
            return JsonRpcRequest.from_dict(data)
        return JsonRpcNotification.from_dict(data)
    return JsonRpcResponse.from_dict(data)
