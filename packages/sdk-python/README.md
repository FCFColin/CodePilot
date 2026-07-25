# codepilot-sdk

Python SDK for the [CodePilot](https://github.com/codepilot-ai) AI coding agent.

A lightweight, dependency-free client that speaks **JSON-RPC 2.0** over stdio
(NDJSON framing) with a CodePilot sidecar subprocess. Lets Python programs
create sessions, send messages, stream agent events, and manage conversations.

- **Zero runtime dependencies** (Python ≥ 3.9). `httpx` is optional for HTTP transport.
- **Sync and async** clients with identical APIs.
- **Type-annotated** dataclass models.

## Positioning

This is the **public Python SDK** for CodePilot, distributed on PyPI as
`codepilot-sdk` (MIT). It is intended for external developers who want to drive
the CodePilot agent from Python programs.

The SDK ships two transports:

- **Stdio (default):** JSON-RPC 2.0 over NDJSON framing, spawning a `codepilot`
  sidecar subprocess. This is the primary transport and has no third-party
  runtime dependencies.
- **HTTP (optional):** a request/response transport backed by the CodePilot
  HTTP server (`pip install "codepilot-sdk[http]"`).

### Contract validation (HTTP transport)

The HTTP transport's request/response contract is validated against an
**OpenAPI spec** that is auto-generated from the CodePilot HTTP server route
definitions (`packages/core/src/http-server/routes.ts`) — see plan item
**P3-C-1**. The generated spec is the source of truth for endpoint paths,
request bodies, and response shapes consumed by `HttpTransport`. When the HTTP
server adds or changes a route, the OpenAPI spec is regenerated and the SDK's
HTTP models are checked against it.

## Install

```bash
pip install codepilot-sdk
# optional: HTTP transport support
pip install "codepilot-sdk[http]"
```

The SDK needs the `codepilot` binary on your `PATH`. Alternatively point at it
explicitly via the `CODEPILOT_BINARY` environment variable or the
`binary_path` argument.

## Quick start

### Synchronous

```python
from codepilot import CodePilotClient

with CodePilotClient() as client:
    session = client.new_session(model="gpt-4o")
    response = client.send_message(session.id, "Explain this codebase")
    print(response.text)
    for call in response.tool_calls:
        print(f"  tool: {call.name} args={call.args}")
```

### Asynchronous

```python
import asyncio
from codepilot import AsyncCodePilotClient

async def main():
    async with AsyncCodePilotClient() as client:
        session = await client.new_session()
        async for event in client.stream_message(session.id, "Hello!"):
            print(event.kind, event.data)

asyncio.run(main())
```

### Streaming

`stream_message` yields `AgentEvent` objects as they arrive, terminating on a
`done` or `error` event:

```python
for event in client.stream_message(session.id, "Refactor this function"):
    if event.kind == "text_delta":
        print(event.data["text"], end="", flush=True)
```

## API reference

### `CodePilotClient(binary_path=None, cwd=None, rpc_args=None)`

| Method | Returns | Description |
| --- | --- | --- |
| `start()` / `stop()` | `None` | Manage the sidecar subprocess. |
| `new_session(model=None, system_prompt=None)` | `Session` | Create a conversation. |
| `send_message(session_id, message, attachments=None)` | `AgentResponse` | Send a message and wait for the full reply. |
| `stream_message(session_id, message)` | `Iterator[AgentEvent]` | Stream events as they arrive. |
| `cancel(session_id)` | `None` | Cancel an in-progress request. |
| `list_sessions()` | `list[Session]` | List all sessions. |
| `get_session(session_id)` | `Session \| None` | Fetch one session. |
| `delete_session(session_id)` | `None` | Delete a session. |

`AsyncCodePilotClient` mirrors these as coroutines / async generators.

### Models

- `Session(id, created_at, title?, model?)`
- `Attachment(kind, name, content_type, content)`
- `AgentResponse(session_id, text, tool_calls, finish_reason)`
- `AgentEvent(kind, data)` — `kind` ∈ `text_delta`, `tool_call_start`, `tool_call_end`, `error`, `done`
- `ToolCall(id, name, args, result?)`

### Exceptions

All inherit from `CodePilotError`:

- `CodePilotNotStartedError` — operation before `start()`.
- `CodePilotBinaryNotFoundError` — binary not on PATH.
- `CodePilotRequestError(code, message)` — sidecar returned a JSON-RPC error.
- `CodePilotTimeoutError` — request timed out.
- `CodePilotConnectionError` — sidecar connection lost.

## Protocol

The SDK uses JSON-RPC 2.0 with NDJSON framing (one JSON object per line) over
the sidecar's stdio. Method names:

| Method | Direction | Kind |
| --- | --- | --- |
| `session/new` | request | create a session |
| `session/send` | request | send a message (full response) |
| `session/stream` | notification | initiate a streaming turn |
| `session/cancel` | notification | cancel in-progress work |
| `session/list` | request | list sessions |
| `session/get` | request | fetch one session |
| `session/delete` | request | delete a session |
| `agent/event` | notification (server→client) | a streamed event |

`StdioTransport` and `HttpTransport` are exposed for advanced use cases; the
HTTP transport requires `httpx` (`pip install "codepilot-sdk[http]"`).

## Development

```bash
pip install -e ".[dev]"
pytest
```

## License

MIT
