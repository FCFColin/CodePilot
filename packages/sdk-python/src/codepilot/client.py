"""Synchronous client for the CodePilot AI coding agent.

The client spawns a CodePilot "sidecar" subprocess that speaks JSON-RPC 2.0
over stdio (NDJSON framing). A typical usage::

    from codepilot import CodePilotClient

    with CodePilotClient() as client:
        session = client.new_session(model="gpt-4o")
        response = client.send_message(session.id, "Hello!")
        print(response.text)
"""

from __future__ import annotations

import subprocess
from typing import Iterator

from .exceptions import (
    CodePilotConnectionError,
    CodePilotNotStartedError,
    CodePilotRequestError,
)
from .models import AgentEvent, AgentResponse, Attachment, Session
from .transport import DEFAULT_TIMEOUT, StdioTransport
from .utils import find_codepilot_binary

# Arguments appended to the binary path to launch the JSON-RPC stdio sidecar.
DEFAULT_RPC_ARGS = ["rpc", "--stdio"]


class CodePilotClient:
    """Synchronous client wrapping a CodePilot sidecar subprocess."""

    def __init__(
        self,
        binary_path: str | None = None,
        cwd: str | None = None,
        rpc_args: list[str] | None = None,
    ) -> None:
        """Initialize the client.

        :param binary_path: Path to the codepilot binary. If omitted, the PATH
            is searched (and the ``CODEPILOT_BINARY`` env var honored).
        :param cwd: Working directory for the sidecar subprocess.
        :param rpc_args: Override the arguments used to launch the sidecar.
            Defaults to ``["rpc", "--stdio"]``.
        """
        self._binary_path = binary_path
        self._cwd = cwd
        self._rpc_args = list(rpc_args) if rpc_args is not None else list(DEFAULT_RPC_ARGS)
        self._process: subprocess.Popen | None = None
        self._transport: StdioTransport | None = None

    # ------------------------------------------------------------------ #
    # Lifecycle
    # ------------------------------------------------------------------ #

    def start(self) -> None:
        """Spawn the codepilot sidecar subprocess."""
        if self._process is not None:
            return  # already started

        binary = self._binary_path or find_codepilot_binary()
        if binary is None:
            raise CodePilotConnectionError(
                "codepilot binary not found. Pass binary_path or ensure "
                "codepilot is on PATH (or set CODEPILOT_BINARY)."
            )

        cmd = [binary, *self._rpc_args]
        self._process = subprocess.Popen(
            cmd,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            cwd=self._cwd,
            text=True,
            encoding="utf-8",
            bufsize=1,  # line buffered
        )
        self._transport = StdioTransport(self._process)

    def stop(self) -> None:
        """Terminate the sidecar subprocess."""
        if self._process is None:
            return
        transport = self._transport
        self._transport = None
        process = self._process
        self._process = None

        if transport is not None and transport.is_alive:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)

    def __enter__(self) -> CodePilotClient:
        self.start()
        return self

    def __exit__(self, *exc: object) -> None:
        self.stop()

    # ------------------------------------------------------------------ #
    # Internals
    # ------------------------------------------------------------------ #

    @property
    def transport(self) -> StdioTransport:
        if self._transport is None:
            raise CodePilotNotStartedError(
                "client is not started; call start() or use it as a context manager"
            )
        return self._transport

    def _request(self, method: str, params: dict | None = None) -> object:
        response = self.transport.send_request(method, params, timeout=DEFAULT_TIMEOUT)
        if response.is_error():
            assert response.error is not None
            raise CodePilotRequestError(response.error.code, response.error.message)
        return response.result

    # ------------------------------------------------------------------ #
    # Sessions & messaging
    # ------------------------------------------------------------------ #

    def new_session(
        self,
        model: str | None = None,
        system_prompt: str | None = None,
    ) -> Session:
        """Create a new conversation session."""
        params: dict = {}
        if model is not None:
            params["model"] = model
        if system_prompt is not None:
            params["system_prompt"] = system_prompt
        result = self._request("session/new", params)
        if not isinstance(result, dict):
            raise CodePilotConnectionError("unexpected response for session/new")
        return Session.from_dict(result)

    def send_message(
        self,
        session_id: str,
        message: str,
        attachments: list[Attachment] | None = None,
    ) -> AgentResponse:
        """Send a message and wait for the full response."""
        params: dict = {"session_id": session_id, "message": message}
        if attachments:
            params["attachments"] = [a.to_dict() for a in attachments]
        result = self._request("session/send", params)
        if not isinstance(result, dict):
            raise CodePilotConnectionError("unexpected response for session/send")
        return AgentResponse.from_dict(result)

    def stream_message(self, session_id: str, message: str) -> Iterator[AgentEvent]:
        """Stream agent events as they arrive.

        Emits ``AgentEvent`` objects until a terminal event (``done`` or
        ``error``) is received or the sidecar closes the stream.
        """
        self.transport.send_notification(
            "session/stream",
            {"session_id": session_id, "message": message},
        )
        while True:
            notif = self.transport.read_notification()
            if notif is None:
                return
            if notif.method == "agent/event":
                event = AgentEvent.from_dict(notif.params)
                yield event
                if event.kind in ("done", "error"):
                    return
            elif notif.method == "agent/done":
                return

    def cancel(self, session_id: str) -> None:
        """Cancel an in-progress request for the given session."""
        self.transport.send_notification("session/cancel", {"session_id": session_id})

    def list_sessions(self) -> list[Session]:
        """List all sessions."""
        result = self._request("session/list")
        if not isinstance(result, list):
            raise CodePilotConnectionError("unexpected response for session/list")
        return [Session.from_dict(item) for item in result if isinstance(item, dict)]

    def get_session(self, session_id: str) -> Session | None:
        """Get a specific session by id, or ``None`` if it does not exist."""
        result = self._request("session/get", {"session_id": session_id})
        if result is None:
            return None
        if not isinstance(result, dict):
            raise CodePilotConnectionError("unexpected response for session/get")
        return Session.from_dict(result)

    def delete_session(self, session_id: str) -> None:
        """Delete a session."""
        self._request("session/delete", {"session_id": session_id})
