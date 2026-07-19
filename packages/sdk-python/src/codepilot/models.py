"""Data models for sessions, messages, and agent events."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from typing import Any


@dataclass
class Session:
    """A CodePilot conversation session."""

    id: str
    created_at: datetime
    title: str | None = None
    model: str | None = None

    @classmethod
    def from_dict(cls, data: dict) -> Session:
        created = data.get("created_at")
        if isinstance(created, str):
            created = datetime.fromisoformat(created)
        elif not isinstance(created, datetime):
            created = datetime.now()
        return cls(
            id=data["id"],
            created_at=created,
            title=data.get("title"),
            model=data.get("model"),
        )

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "created_at": self.created_at.isoformat(),
            "title": self.title,
            "model": self.model,
        }


@dataclass
class Attachment:
    """An attachment to a user message (resource or image)."""

    kind: str  # "resource" | "image"
    name: str
    content_type: str
    content: str | bytes

    def to_dict(self) -> dict:
        payload: Any = self.content
        if isinstance(self.content, bytes):
            import base64

            payload = base64.b64encode(self.content).decode("ascii")
        return {
            "kind": self.kind,
            "name": self.name,
            "content_type": self.content_type,
            "content": payload,
        }


@dataclass
class ToolCall:
    """A tool invocation performed by the agent during a turn."""

    id: str
    name: str
    args: dict = field(default_factory=dict)
    result: Any | None = None

    @classmethod
    def from_dict(cls, data: dict) -> ToolCall:
        return cls(
            id=data["id"],
            name=data["name"],
            args=data.get("args", {}),
            result=data.get("result"),
        )

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "name": self.name,
            "args": self.args,
            "result": self.result,
        }


@dataclass
class AgentResponse:
    """The complete result of a non-streaming ``send_message`` call."""

    session_id: str
    text: str
    tool_calls: list[ToolCall] = field(default_factory=list)
    finish_reason: str = "stop"

    @classmethod
    def from_dict(cls, data: dict) -> AgentResponse:
        calls = [ToolCall.from_dict(c) for c in data.get("tool_calls", [])]
        return cls(
            session_id=data["session_id"],
            text=data.get("text", ""),
            tool_calls=calls,
            finish_reason=data.get("finish_reason", "stop"),
        )

    def to_dict(self) -> dict:
        return {
            "session_id": self.session_id,
            "text": self.text,
            "tool_calls": [c.to_dict() for c in self.tool_calls],
            "finish_reason": self.finish_reason,
        }


@dataclass
class AgentEvent:
    """A single streamed event from ``stream_message``.

    ``kind`` is one of: ``text_delta``, ``tool_call_start``, ``tool_call_end``,
    ``error``, ``done``.
    """

    kind: str
    data: dict = field(default_factory=dict)

    @classmethod
    def from_dict(cls, data: dict) -> AgentEvent:
        return cls(kind=data["kind"], data=data.get("data", {}))

    def to_dict(self) -> dict:
        return {"kind": self.kind, "data": self.data}
