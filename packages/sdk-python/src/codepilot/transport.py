"""Transport layers for JSON-RPC communication with the CodePilot sidecar.

Two transports are provided:

- :class:`StdioTransport` — JSON-RPC over stdio using NDJSON framing. This is
  the default transport and has no third-party dependencies.
- :class:`HttpTransport` — JSON-RPC over HTTP. Optional; requires ``httpx``.
"""

from __future__ import annotations

import threading
from collections import deque
from subprocess import Popen
from typing import Any

from .exceptions import CodePilotConnectionError, CodePilotTimeoutError
from .protocol import (
    JsonRpcNotification,
    JsonRpcRequest,
    JsonRpcResponse,
    parse_message,
)
from .utils import parse_ndjson_line, serialize_ndjson

DEFAULT_TIMEOUT = 30.0


class StdioTransport:
    """JSON-RPC over stdio using NDJSON (one JSON object per line).

    The wrapped :class:`subprocess.Popen` should be opened with ``text=True``
    (or ``encoding="utf-8"``) and ``bufsize=1`` for line buffering.
    """

    def __init__(self, process: Popen) -> None:
        self._process = process
        self._id_counter = 0
        self._notifications: deque[JsonRpcNotification] = deque()
        self._write_lock = threading.Lock()

    @property
    def is_alive(self) -> bool:
        """Whether the underlying process is still running."""
        return self._process.poll() is None

    def _next_id(self) -> int:
        self._id_counter += 1
        return self._id_counter

    def _write(self, payload: dict) -> None:
        stdin = self._process.stdin
        if stdin is None:
            raise CodePilotConnectionError("process stdin is not available")
        line = serialize_ndjson(payload) + "\n"
        with self._write_lock:
            stdin.write(line)
            stdin.flush()

    def _read_line(self, timeout: float | None = None) -> str:
        stdout = self._process.stdout
        if stdout is None:
            raise CodePilotConnectionError("process stdout is not available")

        if timeout is None:
            line = stdout.readline()
        else:
            # Pipes are not selectable on Windows; use a daemon reader thread.
            holder: list[str] = []

            def _reader() -> None:
                holder.append(stdout.readline())

            reader = threading.Thread(target=_reader, daemon=True)
            reader.start()
            reader.join(timeout)
            if reader.is_alive():
                raise CodePilotTimeoutError(
                    f"timed out reading from sidecar after {timeout}s"
                )
            line = holder[0] if holder else ""

        if not line:
            raise CodePilotConnectionError("sidecar stdout closed unexpectedly")
        return line

    def _read_message(self, timeout: float | None = None) -> Any:
        while True:
            line = self._read_line(timeout)
            try:
                data = parse_ndjson_line(line)
            except ValueError:
                # Skip blank or non-JSON lines (e.g. sidecar log noise).
                continue
            return parse_message(data)

    def send_request(
        self,
        method: str,
        params: dict | None = None,
        timeout: float | None = DEFAULT_TIMEOUT,
    ) -> JsonRpcResponse:
        """Send a request and block until the matching response arrives.

        Notifications emitted by the sidecar while waiting are buffered and
        retrievable via :meth:`read_notification`.
        """
        if not self.is_alive:
            raise CodePilotConnectionError("sidecar process is not running")
        req_id = self._next_id()
        request = JsonRpcRequest(id=req_id, method=method, params=params or {})
        self._write(request.to_dict())

        while True:
            msg = self._read_message(timeout)
            if isinstance(msg, JsonRpcResponse):
                if msg.id == req_id:
                    return msg
                # A response for a different request id — drop it.
                continue
            if isinstance(msg, JsonRpcNotification):
                self._notifications.append(msg)
            # Unsolicited requests from the sidecar are ignored.

    def send_notification(self, method: str, params: dict | None = None) -> None:
        """Send a one-way notification (no response expected)."""
        notif = JsonRpcNotification(method=method, params=params or {})
        self._write(notif.to_dict())

    def read_notification(self, timeout: float | None = None) -> JsonRpcNotification | None:
        """Return the next buffered/arriving notification, or ``None`` on EOF."""
        if self._notifications:
            return self._notifications.popleft()
        try:
            msg = self._read_message(timeout)
        except CodePilotConnectionError:
            return None
        except CodePilotTimeoutError:
            return None
        return msg if isinstance(msg, JsonRpcNotification) else None


class HttpTransport:
    """JSON-RPC over HTTP. Optional; requires the ``httpx`` package.

    Install with: ``pip install codepilot-sdk[http]``
    """

    def __init__(self, url: str) -> None:
        self.url = url
        self._id_counter = 0

    def _next_id(self) -> int:
        self._id_counter += 1
        return self._id_counter

    async def send_request_async(
        self,
        method: str,
        params: dict | None = None,
    ) -> JsonRpcResponse:
        """Send a request over HTTP and await the response."""
        try:
            import httpx  # type: ignore[import-not-found]
        except ImportError as exc:  # pragma: no cover - exercised only without httpx
            raise ImportError(
                "HttpTransport requires httpx. Install with "
                "'pip install codepilot-sdk[http]'."
            ) from exc

        request = JsonRpcRequest(
            id=self._next_id(), method=method, params=params or {}
        )
        async with httpx.AsyncClient() as client:
            resp = await client.post(self.url, json=request.to_dict())
            resp.raise_for_status()
            return JsonRpcResponse.from_dict(resp.json())

    def send_request(
        self,
        method: str,
        params: dict | None = None,
    ) -> JsonRpcResponse:
        """Synchronous convenience wrapper using a short-lived httpx client."""
        try:
            import httpx  # type: ignore[import-not-found]
        except ImportError as exc:  # pragma: no cover
            raise ImportError(
                "HttpTransport requires httpx. Install with "
                "'pip install codepilot-sdk[http]'."
            ) from exc

        request = JsonRpcRequest(
            id=self._next_id(), method=method, params=params or {}
        )
        with httpx.Client() as client:
            resp = client.post(self.url, json=request.to_dict())
            resp.raise_for_status()
            return JsonRpcResponse.from_dict(resp.json())
