"""Provider tests - test provider anthropic."""

from __future__ import annotations

import pytest
import respx

from codepilot.providers._impl.anthropic import AnthropicProvider
from codepilot.providers._impl._request_builder import convert_messages_anthropic
from codepilot.providers.base import (
    Done,
    Message,
    TextDelta,
    ThinkingDelta,
    ToolCall,
    Usage,
)
from tests.unit.providers._helpers import *  # noqa: F403


class TestAnthropicSpecialHandling:
    """Anthropic Provider 特殊处理测试。"""

    @pytest.mark.parametrize(
        "content,expect_is_error",
        [
            pytest.param("Error: file not found", True, id="error_prefix"),
            pytest.param("文件内容读取成功", False, id="success_content"),
        ],
    )
    def test_tool_result_is_error_flag(
        self, content: str, expect_is_error: bool
    ) -> None:
        """工具结果的 is_error 标志由内容前缀决定。"""
        provider = AnthropicProvider(_anthropic_config())
        result = provider.format_tool_result(
            role="user",
            tool_call_id="toolu_1",
            content=content,
        )
        block = result["content"][0]
        if expect_is_error:
            assert block["is_error"] is True
        else:
            assert "is_error" not in block

    def test_thinking_blocks_preserved_in_convert_messages(self) -> None:
        """assistant 消息中的 thinking blocks 被原样保留。"""
        provider = AnthropicProvider(_anthropic_config())
        # 模拟含 thinking block 的 assistant 消息
        content_with_thinking = [
            {"type": "thinking", "thinking": "让我分析一下..."},
            {"type": "text", "text": "这是回复"},
        ]
        messages = [
            Message(role="assistant", content=content_with_thinking),
        ]
        result = convert_messages_anthropic(messages)
        # thinking block 应被原样保留
        assert result[0]["role"] == "assistant"
        assert isinstance(result[0]["content"], list)
        assert len(result[0]["content"]) == 2
        assert result[0]["content"][0]["type"] == "thinking"
        assert result[0]["content"][0]["thinking"] == "让我分析一下..."
        assert result[0]["content"][1]["type"] == "text"

    def test_thinking_blocks_with_tool_use_preserved(self) -> None:
        """assistant 消息中 thinking + tool_use blocks 被完整保留。"""
        provider = AnthropicProvider(_anthropic_config())
        content_with_thinking = [
            {"type": "thinking", "thinking": "需要读取文件..."},
            {
                "type": "tool_use",
                "id": "toolu_1",
                "name": "read_file",
                "input": {"path": "a.py"},
            },
        ]
        messages = [
            Message(role="assistant", content=content_with_thinking),
        ]
        result = convert_messages_anthropic(messages)
        assert len(result[0]["content"]) == 2
        assert result[0]["content"][0]["type"] == "thinking"
        assert result[0]["content"][1]["type"] == "tool_use"


# ============================================================================
# TestFinishReasonLength：finish_reason="length" 截断提示测试
# ============================================================================


class TestAnthropicNonStreamBlocks:
    """覆盖 Anthropic 非流式 content blocks 解析（lines 314-335）。"""

    async def test_non_stream_thinking_block(self) -> None:
        """Anthropic 非流式 thinking block → ThinkingDelta（覆盖 316-317）。"""
        resp = {
            "id": "msg_1",
            "type": "message",
            "role": "assistant",
            "content": [
                {"type": "thinking", "thinking": "让我想想..."},
                {"type": "text", "text": "答案是 42"},
            ],
            "model": "claude-3",
            "stop_reason": "end_turn",
            "usage": {"input_tokens": 5, "output_tokens": 10},
        }
        with respx.mock:
            respx.post(_ANTHROPIC_URL).mock(return_value=_json_response(resp))
            provider = AnthropicProvider(_anthropic_config())
            events = await _collect(
                provider.chat([Message(role="user", content="hi")], stream=False)
            )
        thinking_events = [e for e in events if isinstance(e, ThinkingDelta)]
        assert len(thinking_events) == 1
        assert thinking_events[0].text == "让我想想..."
        text_events = [e for e in events if isinstance(e, TextDelta)]
        assert len(text_events) == 1
        assert text_events[0].text == "答案是 42"

    async def test_non_stream_tool_use_block(self) -> None:
        """Anthropic 非流式 tool_use block → ToolCall（覆盖 318-335）。"""
        resp = {
            "id": "msg_1",
            "type": "message",
            "role": "assistant",
            "content": [
                {
                    "type": "tool_use",
                    "id": "toolu_1",
                    "name": "search",
                    "input": {"q": "test"},
                }
            ],
            "model": "claude-3",
            "stop_reason": "tool_use",
            "usage": {"input_tokens": 5, "output_tokens": 10},
        }
        with respx.mock:
            respx.post(_ANTHROPIC_URL).mock(return_value=_json_response(resp))
            provider = AnthropicProvider(_anthropic_config())
            events = await _collect(
                provider.chat([Message(role="user", content="hi")], stream=False)
            )
        tool_calls = [e for e in events if isinstance(e, ToolCall)]
        assert len(tool_calls) == 1
        assert tool_calls[0].id == "toolu_1"
        assert tool_calls[0].name == "search"
        assert tool_calls[0].arguments == {"q": "test"}

    async def test_non_stream_tool_use_string_input_repaired(self) -> None:
        """Anthropic 非流式 tool_use input 为字符串时尝试修复（覆盖 322-330）。"""
        resp = {
            "id": "msg_1",
            "type": "message",
            "role": "assistant",
            "content": [
                {
                    "type": "tool_use",
                    "id": "toolu_1",
                    "name": "search",
                    "input": '{"q": "test",}',
                }
            ],
            "model": "claude-3",
            "stop_reason": "tool_use",
            "usage": {"input_tokens": 5, "output_tokens": 10},
        }
        with respx.mock:
            respx.post(_ANTHROPIC_URL).mock(return_value=_json_response(resp))
            provider = AnthropicProvider(_anthropic_config())
            events = await _collect(
                provider.chat([Message(role="user", content="hi")], stream=False)
            )
        tool_calls = [e for e in events if isinstance(e, ToolCall)]
        assert len(tool_calls) == 1
        # 字符串 input 被 repair_json 修复
        assert tool_calls[0].arguments == {"q": "test"}

    async def test_non_stream_tool_use_invalid_string_input(self) -> None:
        """Anthropic 非流式 tool_use input 为无效字符串 → 空 dict（覆盖 329-330）。"""
        resp = {
            "id": "msg_1",
            "type": "message",
            "role": "assistant",
            "content": [
                {
                    "type": "tool_use",
                    "id": "toolu_1",
                    "name": "bad",
                    "input": "<<<invalid>>>",
                }
            ],
            "model": "claude-3",
            "stop_reason": "tool_use",
            "usage": {"input_tokens": 5, "output_tokens": 10},
        }
        with respx.mock:
            respx.post(_ANTHROPIC_URL).mock(return_value=_json_response(resp))
            provider = AnthropicProvider(_anthropic_config())
            events = await _collect(
                provider.chat([Message(role="user", content="hi")], stream=False)
            )
        tool_calls = [e for e in events if isinstance(e, ToolCall)]
        assert len(tool_calls) == 1
        assert tool_calls[0].arguments == {}

    async def test_non_stream_mixed_blocks(self) -> None:
        """Anthropic 非流式混合 blocks：thinking + text + tool_use。"""
        resp = {
            "id": "msg_1",
            "type": "message",
            "role": "assistant",
            "content": [
                {"type": "thinking", "thinking": "分析中..."},
                {"type": "text", "text": "执行搜索"},
                {
                    "type": "tool_use",
                    "id": "toolu_1",
                    "name": "search",
                    "input": {"q": "test"},
                },
            ],
            "model": "claude-3",
            "stop_reason": "tool_use",
            "usage": {"input_tokens": 5, "output_tokens": 15},
        }
        with respx.mock:
            respx.post(_ANTHROPIC_URL).mock(return_value=_json_response(resp))
            provider = AnthropicProvider(_anthropic_config())
            events = await _collect(
                provider.chat([Message(role="user", content="hi")], stream=False)
            )
        assert isinstance(events[0], Usage)
        assert isinstance(events[1], ThinkingDelta)
        assert isinstance(events[2], TextDelta)
        assert isinstance(events[3], ToolCall)
        assert isinstance(events[-1], Done)


# ============================================================================
# TestOpenAIStreamingEdgeCases：OpenAI 流式边界用例
# ============================================================================
