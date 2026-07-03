from dataclasses import dataclass
from typing import Any


@dataclass
class TextDelta:
    text: str


@dataclass
class ThinkingDelta:
    text: str


@dataclass
class ToolCall:
    id: str
    name: str
    arguments: dict[str, Any]


@dataclass
class Usage:
    input_tokens: int
    output_tokens: int


@dataclass
class Done:
    stop_reason: str


AgentEvent = TextDelta | ThinkingDelta | ToolCall | Usage | Done


@dataclass
class Message:
    role: str
    content: Any


@dataclass
class ToolCallResult:
    tool_call_id: str
    content: str
    is_error: bool = False
