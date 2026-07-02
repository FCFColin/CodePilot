from __future__ import annotations

from codepilot.providers._impl._request_builder import (
    convert_messages_anthropic,
    convert_messages_openai,
    format_assistant_message_anthropic,
    format_assistant_message_openai,
    format_tool_result_anthropic,
    format_tool_result_openai,
)
from codepilot.providers.base import Message, ToolCall


class TestConvertMessagesAnthropic:
    def test_str_content(self) -> None:
        msgs = [Message(role="user", content="hello")]
        result = convert_messages_anthropic(msgs)
        assert result == [{"role": "user", "content": "hello"}]

    def test_list_content_passthrough(self) -> None:
        content = [
            {"type": "thinking", "thinking": "..."},
            {"type": "text", "text": "hi"},
        ]
        msgs = [Message(role="assistant", content=content)]
        result = convert_messages_anthropic(msgs)
        assert result[0]["content"] is content

    def test_raw_dict_passthrough(self) -> None:
        msgs: list[dict] = [{"role": "user", "content": "hello"}]
        result = convert_messages_anthropic(msgs)
        assert result == [{"role": "user", "content": "hello"}]

    def test_nested_dict_content_unwrapped(self) -> None:
        inner = {"role": "assistant", "content": "nested"}
        msgs = [Message(role="user", content=inner)]
        result = convert_messages_anthropic(msgs)
        assert result == [inner]

    def test_nested_dict_in_raw_dict_unwrapped(self) -> None:
        inner = {"role": "assistant", "content": "nested"}
        msgs: list[dict] = [{"role": "user", "content": inner}]
        result = convert_messages_anthropic(msgs)
        assert result == [inner]

    def test_mixed_messages(self) -> None:
        inner = {"role": "assistant", "content": "nested"}
        msgs = [
            Message(role="user", content="direct"),
            Message(role="assistant", content=inner),
        ]
        result = convert_messages_anthropic(msgs)
        assert len(result) == 2
        assert result[0] == {"role": "user", "content": "direct"}
        assert result[1] == inner

    def test_empty_list(self) -> None:
        assert convert_messages_anthropic([]) == []

    def test_none_content_in_dict(self) -> None:
        msgs: list[dict] = [{"role": "user"}]
        result = convert_messages_anthropic(msgs)
        assert result == [{"role": "user"}]


class TestConvertMessagesOpenAI:
    def test_str_content(self) -> None:
        msgs = [Message(role="user", content="hello")]
        result = convert_messages_openai(msgs)
        assert result == [{"role": "user", "content": "hello"}]

    def test_none_content_converts_to_str(self) -> None:
        msgs = [Message(role="user", content=None)]
        result = convert_messages_openai(msgs)
        assert result == [{"role": "user", "content": "None"}]

    def test_dict_content_passthrough(self) -> None:
        content = {"type": "text", "text": "hi"}
        msgs = [Message(role="assistant", content=content)]
        result = convert_messages_openai(msgs)
        assert result == [{"role": "assistant", "content": content}]

    def test_list_content_passthrough(self) -> None:
        content = [{"type": "text", "text": "hi"}]
        msgs = [Message(role="assistant", content=content)]
        result = convert_messages_openai(msgs)
        assert result == [{"role": "assistant", "content": content}]

    def test_raw_dict_passthrough(self) -> None:
        msgs: list[dict] = [{"role": "user", "content": "hello"}]
        result = convert_messages_openai(msgs)
        assert result == [{"role": "user", "content": "hello"}]

    def test_nested_dict_content_unwrapped(self) -> None:
        inner = {"role": "assistant", "content": "nested"}
        msgs = [Message(role="user", content=inner)]
        result = convert_messages_openai(msgs)
        assert result == [inner]

    def test_nested_dict_in_raw_dict_unwrapped(self) -> None:
        inner = {"role": "assistant", "content": "nested"}
        msgs: list[dict] = [{"role": "user", "content": inner}]
        result = convert_messages_openai(msgs)
        assert result == [inner]

    def test_empty_list(self) -> None:
        assert convert_messages_openai([]) == []

    def test_integer_content_converted_to_str(self) -> None:
        msgs = [Message(role="user", content=42)]
        result = convert_messages_openai(msgs)
        assert result == [{"role": "user", "content": "42"}]


class TestFormatToolResultAnthropic:
    def test_success_result(self) -> None:
        result = format_tool_result_anthropic("user", "toolu_123", "output")
        assert result["role"] == "user"
        assert result["content"][0]["type"] == "tool_result"
        assert result["content"][0]["tool_use_id"] == "toolu_123"
        assert "is_error" not in result["content"][0]

    def test_error_result_sets_is_error_flag(self) -> None:
        result = format_tool_result_anthropic("user", "toolu_123", "Error: failed")
        assert result["content"][0]["is_error"] is True

    def test_empty_content(self) -> None:
        result = format_tool_result_anthropic("user", "toolu_123", "")
        assert result["content"][0]["content"] == ""

    def test_custom_role(self) -> None:
        result = format_tool_result_anthropic("assistant", "toolu_123", "data")
        assert result["role"] == "assistant"


class TestFormatAssistantMessageAnthropic:
    def test_text_only(self) -> None:
        result = format_assistant_message_anthropic("hello", [])
        assert result["role"] == "assistant"
        assert result["content"] == [{"type": "text", "text": "hello"}]

    def test_tool_calls_only(self) -> None:
        tc = ToolCall(id="tc1", name="read_file", arguments={"path": "x"})
        result = format_assistant_message_anthropic("", [tc])
        assert len(result["content"]) == 1
        assert result["content"][0]["type"] == "tool_use"
        assert result["content"][0]["name"] == "read_file"

    def test_text_and_tool_calls(self) -> None:
        tc = ToolCall(id="tc1", name="read_file", arguments={"path": "x"})
        result = format_assistant_message_anthropic("thinking...", [tc])
        assert len(result["content"]) == 2
        assert result["content"][0]["type"] == "text"
        assert result["content"][1]["type"] == "tool_use"

    def test_multiple_tool_calls(self) -> None:
        tcs = [
            ToolCall(id="tc1", name="read_file", arguments={"path": "a"}),
            ToolCall(id="tc2", name="write_file", arguments={"path": "b"}),
        ]
        result = format_assistant_message_anthropic("", tcs)
        assert len(result["content"]) == 2
        assert result["content"][0]["name"] == "read_file"
        assert result["content"][1]["name"] == "write_file"

    def test_empty_text_no_tool_calls(self) -> None:
        result = format_assistant_message_anthropic("", [])
        assert result["content"] == []


class TestFormatToolResultOpenAI:
    def test_basic_result(self) -> None:
        result = format_tool_result_openai("tool", "call_123", "output")
        assert result["role"] == "tool"
        assert result["tool_call_id"] == "call_123"
        assert result["content"] == "output"

    def test_custom_role(self) -> None:
        result = format_tool_result_openai("user", "call_123", "data")
        assert result["role"] == "user"

    def test_empty_content(self) -> None:
        result = format_tool_result_openai("tool", "call_123", "")
        assert result["content"] == ""


class TestFormatAssistantMessageOpenAI:
    def test_text_only(self) -> None:
        result = format_assistant_message_openai("hello", [])
        assert result == {"role": "assistant", "content": "hello"}

    def test_empty_text_no_tool_calls(self) -> None:
        result = format_assistant_message_openai("", [])
        assert result == {"role": "assistant", "content": ""}

    def test_with_tool_calls(self) -> None:
        tc = ToolCall(id="call1", name="read_file", arguments={"path": "x"})
        result = format_assistant_message_openai("text", [tc])
        assert result["role"] == "assistant"
        assert result["content"] == "text"
        assert len(result["tool_calls"]) == 1
        assert result["tool_calls"][0]["id"] == "call1"
        assert result["tool_calls"][0]["function"]["name"] == "read_file"

    def test_multiple_tool_calls(self) -> None:
        tcs = [
            ToolCall(id="c1", name="read_file", arguments={"path": "a"}),
            ToolCall(id="c2", name="write_file", arguments={"path": "b"}),
        ]
        result = format_assistant_message_openai("", tcs)
        assert len(result["tool_calls"]) == 2
        assert result["tool_calls"][0]["function"]["name"] == "read_file"
        assert result["tool_calls"][1]["function"]["name"] == "write_file"

    def test_tool_arguments_json_serialized(self) -> None:
        tc = ToolCall(id="c1", name="search", arguments={"query": "hello", "limit": 5})
        result = format_assistant_message_openai("", [tc])
        import json

        parsed = json.loads(result["tool_calls"][0]["function"]["arguments"])
        assert parsed == {"query": "hello", "limit": 5}
