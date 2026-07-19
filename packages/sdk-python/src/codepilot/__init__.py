"""CodePilot Python SDK.

A lightweight, dependency-free client for the CodePilot AI coding agent.
The SDK speaks JSON-RPC 2.0 over stdio (NDJSON framing) with a CodePilot
sidecar subprocess, and optionally over HTTP when ``httpx`` is installed.

Quick start::

    from codepilot import CodePilotClient

    with CodePilotClient() as client:
        session = client.new_session(model="gpt-4o")
        response = client.send_message(session.id, "Explain this codebase")
        print(response.text)

For async code::

    import asyncio
    from codepilot import AsyncCodePilotClient

    async def main():
        async with AsyncCodePilotClient() as client:
            session = await client.new_session()
            async for event in client.stream_message(session.id, "Hello"):
                print(event)

    asyncio.run(main())
"""

from __future__ import annotations

from .async_client import AsyncCodePilotClient
from .client import CodePilotClient
from .exceptions import (
    CodePilotBinaryNotFoundError,
    CodePilotConnectionError,
    CodePilotError,
    CodePilotNotStartedError,
    CodePilotRequestError,
    CodePilotTimeoutError,
)
from .models import AgentEvent, AgentResponse, Attachment, Session, ToolCall
from .protocol import (
    JsonRpcError,
    JsonRpcNotification,
    JsonRpcRequest,
    JsonRpcResponse,
    parse_message,
)
from .transport import HttpTransport, StdioTransport
from .utils import (
    ensure_binary_installed,
    find_codepilot_binary,
    parse_ndjson_line,
    serialize_ndjson,
)

__version__ = "0.1.0"

__all__ = [
    # clients
    "CodePilotClient",
    "AsyncCodePilotClient",
    # transports
    "StdioTransport",
    "HttpTransport",
    # models
    "Session",
    "Attachment",
    "AgentResponse",
    "AgentEvent",
    "ToolCall",
    # protocol
    "JsonRpcRequest",
    "JsonRpcResponse",
    "JsonRpcNotification",
    "JsonRpcError",
    "parse_message",
    # exceptions
    "CodePilotError",
    "CodePilotNotStartedError",
    "CodePilotBinaryNotFoundError",
    "CodePilotRequestError",
    "CodePilotTimeoutError",
    "CodePilotConnectionError",
    # utils
    "find_codepilot_binary",
    "ensure_binary_installed",
    "parse_ndjson_line",
    "serialize_ndjson",
    # meta
    "__version__",
]
