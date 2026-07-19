"""Asynchronous client for the CodePilot AI coding agent.

Mirror of :class:`codepilot.client.CodePilotClient` built on ``asyncio``.
The sidecar is spawned with :func:`asyncio.create_subprocess_exec` so that
reads never block the event loop. A typical usage::

    import asyncio
    from codepilot import AsyncCodePilotClient

    async def main():
        async with AsyncCodePilotClient() as client:
            session = await client.new_session()
            async for event in client.stream_message(session.id, "Hello!"):
                print(event)

    asyncio.run(main())
"""

from __future__ import annotations

import asyncio
from collections import deque
from typing import AsyncIterator

from .exceptions import (
    CodePilotConnectionError,
    CodePilotNotStartedError,
    CodePilotRequestError,
    CodePilotTimeoutError,
)
from .models import AgentEvent, AgentResponse, Attachment, Session
from .protocol import (
    JsonRpcNotification,
    JsonRpcRequest,
    JsonRpcResponse,
    parse_message,
)
from .transport import DEFAULT_TIMEOUT
from .utils import find_codepilot_binary, parse_ndjson_line, serialize_ndjson

DEFAULT_RPC_ARGS = ["rpc", "--stdio"]


class AsyncCodePilotClient:
    """Asynchronous client wrapping a CodePilot sidecar subprocess."""

    def __init__(
        self,
        binary_path: str | None = None,
        cwd: str | None = None,
        rpc_args: list[str] | None = None,
    ) -> None:
        self._binary_path = binary_path
        self._cwd = cwd
        self._rpc_args = list(rpc_args) if rpc_args is not None else list(DEFAULT_RPC_ARGS)
        self._process: asyncio.subprocess.Process | None = None
        self._id_counter = 0
        self._notifications: deque[JsonRpcNotification] = deque()

    # ------------------------------------------------------------------ #
    # Lifecycle
    # ------------------------------------------------------------------ #

    async def start(self) -> None:
        if self._process is not None:
            return
        binary = self._binary_path or find_codepilot_binary()
        if binary is None:
            raise CodePilotConnectionError(
                "codepilot binary not found. Pass binary_path or ensure "
                "codepilot is on PATH (or set CODEPILOT_BINARY)."
            )
        cmd = [binary, *self._rpc_args]
        self._process = await asyncio.create_subprocess_exec(
            *cmd,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            cwd=self._cwd,
        )

    async def stop(self) -> None:
        process = self._process
        self._process = None
        if process is None:
            return
        if process.returncode is None:
            process.terminate()
            try:
                await asyncio.wait_for(process.wait(), timeout=5)
            except asyncio.TimeoutError:
                process.kill()
                await process.wait()

    async def __aenter__(self) -> AsyncCodePilotClient:
        await self.start()
        return self

    async def __aexit__(self, *exc: object) -> None:
        await self.stop()

    # ------------------------------------------------------------------ #
    # Internals
    # ------------------------------------------------------------------ #

    @property
    def process(self) -> asyncio.subprocess.Process:
        if self._process is None:
            raise CodePilotNotStartedError(
                "client is not started; call start() or use it as a context manager"
            )
        return self._process

    def _next_id(self) -> int:
        self._id_counter += 1
        return self._id_counter

    async def _write(self, payload: dict) -> None:
        process = self.process
        stdin = process.stdin
        if stdin is None:
            raise CodePilotConnectionError("sidecar stdin is not available")
        line = serialize_ndjson(payload).encode("utf-8") + b"\n"
        stdin.write(line)
        await stdin.drain()

    async def _read_line(self, timeout: float | None = None) -> str:
        process = self.process
        stdout = process.stdout
        if stdout is None:
            raise CodePilotConnectionError("sidecar stdout is not available")
        try:
            if timeout is None:
                raw = await stdout.readline()
            else:
                raw = await asyncio.wait_for(stdout.readline(), timeout)
        except asyncio.TimeoutError as exc:
            raise CodePilotTimeoutError(
                f"timed out reading from sidecar after {timeout}s"
            ) from exc
        if not raw:
            raise CodePilotConnectionError("sidecar stdout closed unexpectedly")
        return raw.decode("utf-8")

    async def _read_message(self, timeout: float | None = None):
        while True:
            line = await self._read_line(timeout)
            try:
                data = parse_ndjson_line(line)
            except ValueError:
                continue
            return parse_message(data)

    async def _request(self, method: str, params: dict | None = None) -> object:
        req_id = self._next_id()
        request = JsonRpcRequest(id=req_id, method=method, params=params or {})
        await self._write(request.to_dict())
        while True:
            msg = await self._read_message(DEFAULT_TIMEOUT)
            if isinstance(msg, JsonRpcResponse):
                if msg.id == req_id:
                    if msg.is_error():
                        assert msg.error is not None
                        raise CodePilotRequestError(msg.error.code, msg.error.message)
                    return msg.result
                continue
            if isinstance(msg, JsonRpcNotification):
                self._notifications.append(msg)

    async def _read_notification(
        self, timeout: float | None = None
    ) -> JsonRpcNotification | None:
        if self._notifications:
            return self._notifications.popleft()
        try:
            msg = await self._read_message(timeout)
        except (CodePilotConnectionError, CodePilotTimeoutError):
            return None
        return msg if isinstance(msg, JsonRpcNotification) else None

    # ------------------------------------------------------------------ #
    # Sessions & messaging
    # ------------------------------------------------------------------ #

    async def new_session(
        self,
        model: str | None = None,
        system_prompt: str | None = None,
    ) -> Session:
        params: dict = {}
        if model is not None:
            params["model"] = model
        if system_prompt is not None:
            params["system_prompt"] = system_prompt
        result = await self._request("session/new", params)
        if not isinstance(result, dict):
            raise CodePilotConnectionError("unexpected response for session/new")
        return Session.from_dict(result)

    async def send_message(
        self,
        session_id: str,
        message: str,
        attachments: list[Attachment] | None = None,
    ) -> AgentResponse:
        params: dict = {"session_id": session_id, "message": message}
        if attachments:
            params["attachments"] = [a.to_dict() for a in attachments]
        result = await self._request("session/send", params)
        if not isinstance(result, dict):
            raise CodePilotConnectionError("unexpected response for session/send")
        return AgentResponse.from_dict(result)

    async def stream_message(
        self, session_id: str, message: str
    ) -> AsyncIterator[AgentEvent]:
        await self._write(
            JsonRpcNotification(
                method="session/stream",
                params={"session_id": session_id, "message": message},
            ).to_dict()
        )
        while True:
            notif = await self._read_notification()
            if notif is None:
                return
            if notif.method == "agent/event":
                event = AgentEvent.from_dict(notif.params)
                yield event
                if event.kind in ("done", "error"):
                    return
            elif notif.method == "agent/done":
                return

    async def cancel(self, session_id: str) -> None:
        await self._write(
            JsonRpcNotification(
                method="session/cancel", params={"session_id": session_id}
            ).to_dict()
        )

    async def list_sessions(self) -> list[Session]:
        result = await self._request("session/list")
        if not isinstance(result, list):
            raise CodePilotConnectionError("unexpected response for session/list")
        return [Session.from_dict(item) for item in result if isinstance(item, dict)]

    async def get_session(self, session_id: str) -> Session | None:
        result = await self._request("session/get", {"session_id": session_id})
        if result is None:
            return None
        if not isinstance(result, dict):
            raise CodePilotConnectionError("unexpected response for session/get")
        return Session.from_dict(result)

    async def delete_session(self, session_id: str) -> None:
        await self._request("session/delete", {"session_id": session_id})
