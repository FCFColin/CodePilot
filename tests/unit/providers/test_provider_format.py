"""Provider tests - test provider format."""

from __future__ import annotations

import json
from typing import Any

import pytest

from codepilot.providers._impl.anthropic import AnthropicProvider
from codepilot.providers._impl._request_builder import (
    convert_messages_anthropic,
    convert_messages_openai,
)
from codepilot.providers.base import (
    Message,
    ToolCall,
)
from codepilot.providers._impl.openai_compat import OpenAICompatProvider
from tests.unit.providers._helpers import *  # noqa: F403


class TestFormatToolResult:
    """format_tool_result 格式正确性测试。"""

    def test_deepseek_format_tool_result(self) -> None:
        """DeepSeek 工具结果为 OpenAI tool 消息格式。"""
        provider = OpenAICompatProvider(_provider_config())
        result = provider.format_tool_result(
            role="tool",
            tool_call_id="call_123",
            content="文件内容",
        )
        assert result["role"] == "tool"
        assert result["tool_call_id"] == "call_123"
        assert result["content"] == "文件内容"
        # 确认 TypedDict 键集
        assert set(result.keys()) == {"role", "tool_call_id", "content"}

    def test_anthropic_format_tool_result(self) -> None:
        """Anthropic 工具结果为 user 角色 + tool_result block。"""
        provider = AnthropicProvider(_anthropic_config())
        result = provider.format_tool_result(
            role="user",
            tool_call_id="toolu_456",
            content="执行成功",
        )
        assert result["role"] == "user"
        assert isinstance(result["content"], list)
        assert len(result["content"]) == 1
        block = result["content"][0]
        assert block["type"] == "tool_result"
        assert block["tool_use_id"] == "toolu_456"
        assert block["content"] == "执行成功"


# ============================================================================
# TestFormatAssistantMessage
# ============================================================================


class TestFormatAssistantMessage:
    """format_assistant_message 格式正确性测试。"""

    @pytest.mark.parametrize(
        "provider_factory,text,tool_calls,expected_role",
        [
            (_provider_config, "你好", [], "assistant"),
            (_anthropic_config, "你好", [], "assistant"),
        ],
    )
    def test_no_tool_calls_role(
        self,
        provider_factory: Any,
        text: str,
        tool_calls: list,
        expected_role: str,
    ) -> None:
        """无工具调用时 role 为 assistant。"""
        config = provider_factory()
        if config.type == "openai":
            provider = OpenAICompatProvider(config)
        else:
            provider = AnthropicProvider(config)
        result = provider.format_assistant_message(text, tool_calls)
        assert result["role"] == expected_role

    def test_deepseek_no_tool_calls(self) -> None:
        """DeepSeek 无工具调用时仅含 role 和 content。"""
        provider = OpenAICompatProvider(_provider_config())
        result = provider.format_assistant_message("你好", [])
        assert result["role"] == "assistant"
        assert result["content"] == "你好"
        assert "tool_calls" not in result

    def test_deepseek_with_tool_calls(self) -> None:
        """DeepSeek 有工具调用时包含 tool_calls 列表。"""
        provider = OpenAICompatProvider(_provider_config())
        calls = [
            ToolCall(id="call_1", name="get_weather", arguments={"city": "SF"}),
            ToolCall(id="call_2", name="get_time", arguments={}),
        ]
        result = provider.format_assistant_message("", calls)
        assert result["role"] == "assistant"
        assert result["content"] == ""
        tc_list = result["tool_calls"]
        assert len(tc_list) == 2
        assert tc_list[0]["id"] == "call_1"
        assert tc_list[0]["type"] == "function"
        assert tc_list[0]["function"]["name"] == "get_weather"
        # arguments 为 JSON 字符串
        assert json.loads(tc_list[0]["function"]["arguments"]) == {"city": "SF"}
        assert json.loads(tc_list[1]["function"]["arguments"]) == {}

    def test_anthropic_no_tool_calls(self) -> None:
        """Anthropic 无工具调用时 content 仅含 text block。"""
        provider = AnthropicProvider(_anthropic_config())
        result = provider.format_assistant_message("你好", [])
        assert result["role"] == "assistant"
        assert len(result["content"]) == 1
        assert result["content"][0]["type"] == "text"
        assert result["content"][0]["text"] == "你好"

    def test_anthropic_with_tool_calls(self) -> None:
        """Anthropic 有工具调用时 content 含 text 和 tool_use block。"""
        provider = AnthropicProvider(_anthropic_config())
        calls = [
            ToolCall(id="toolu_1", name="search", arguments={"q": "test"}),
        ]
        result = provider.format_assistant_message("正在搜索", calls)
        assert result["role"] == "assistant"
        assert len(result["content"]) == 2
        assert result["content"][0]["type"] == "text"
        assert result["content"][0]["text"] == "正在搜索"
        block = result["content"][1]
        assert block["type"] == "tool_use"
        assert block["id"] == "toolu_1"
        assert block["name"] == "search"
        assert block["input"] == {"q": "test"}

    def test_anthropic_empty_text_with_tool_calls(self) -> None:
        """Anthropic 空文本 + 工具调用时 content 不含 text block。"""
        provider = AnthropicProvider(_anthropic_config())
        calls = [ToolCall(id="toolu_2", name="run", arguments={})]
        result = provider.format_assistant_message("", calls)
        assert result["role"] == "assistant"
        # 空文本不产生 text block
        assert len(result["content"]) == 1
        assert result["content"][0]["type"] == "tool_use"


# ============================================================================
# TestConvertMessages
# ============================================================================


class TestConvertMessages:
    """_convert_messages 消息转换测试。"""

    def test_deepseek_convert_str_content(self) -> None:
        """DeepSeek 字符串 content 转为标准格式。"""
        provider = OpenAICompatProvider(_provider_config())
        messages = [
            Message(role="user", content="你好"),
            Message(role="assistant", content="你好，有什么可以帮你？"),
        ]
        result = convert_messages_openai(messages)
        assert len(result) == 2
        assert result[0] == {"role": "user", "content": "你好"}
        assert result[1] == {
            "role": "assistant",
            "content": "你好，有什么可以帮你？",
        }

    def test_deepseek_convert_nested_dict_content(self) -> None:
        """DeepSeek 嵌套 dict content（含 role 键）被提取。"""
        provider = OpenAICompatProvider(_provider_config())
        # 模拟 format_assistant_message 输出存为 content
        inner = {"role": "assistant", "content": "回复", "tool_calls": []}
        messages = [Message(role="assistant", content=inner)]
        result = convert_messages_openai(messages)
        assert result[0] == inner

    def test_deepseek_convert_raw_dict(self) -> None:
        """DeepSeek 原始 dict 透传，嵌套 dict content 被提取。"""
        provider = OpenAICompatProvider(_provider_config())
        # 原始 dict（如 format_tool_result 输出）
        tool_msg = {
            "role": "tool",
            "tool_call_id": "call_1",
            "content": "结果",
        }
        # 嵌套 dict content
        nested = {
            "role": "user",
            "content": {"role": "assistant", "content": "内层"},
        }
        result = convert_messages_openai([tool_msg, nested])
        assert result[0] == tool_msg
        assert result[1] == {"role": "assistant", "content": "内层"}

    def test_anthropic_convert_str_content(self) -> None:
        """Anthropic 字符串 content 转为标准格式。"""
        provider = AnthropicProvider(_anthropic_config())
        messages = [Message(role="user", content="你好")]
        result = convert_messages_openai(messages)
        assert result == [{"role": "user", "content": "你好"}]

    def test_anthropic_convert_nested_dict_content(self) -> None:
        """Anthropic 嵌套 dict content（含 role 键）被提取。"""
        provider = AnthropicProvider(_anthropic_config())
        inner = {
            "role": "assistant",
            "content": [{"type": "text", "text": "回复"}],
        }
        messages = [Message(role="assistant", content=inner)]
        result = convert_messages_openai(messages)
        assert result[0] == inner

    def test_anthropic_convert_raw_dict(self) -> None:
        """Anthropic 原始 dict 透传。"""
        provider = AnthropicProvider(_anthropic_config())
        tool_msg = {
            "role": "user",
            "content": [{"type": "tool_result", "tool_use_id": "t1", "content": "ok"}],
        }
        result = convert_messages_anthropic([tool_msg])
        assert result[0] == tool_msg


# ============================================================================
# TestStreamingParse
# ============================================================================
