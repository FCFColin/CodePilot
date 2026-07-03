"""流式响应解析器。

将 Anthropic / OpenAI 兼容的流式与非流式响应解析为统一的 AgentEvent 事件流。
两个 provider 共享此文件，各自有独立的解析函数。
"""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator
from typing import Any

import anthropic
import openai
import structlog

from codepilot_foundation.exceptions import ProviderError
from codepilot.providers.base import (
    AgentEvent,
    Done,
    TextDelta,
    ThinkingDelta,
    ToolCall,
    Usage,
    repair_json,
)

logger = structlog.get_logger(__name__)


# ============================================================================
# Anthropic 流解析
# ============================================================================


async def iter_stream_anthropic(  # noqa: PLR0915
    response: Any,
    request_timeout: float,
) -> AsyncIterator[AgentEvent]:
    """解析 Anthropic 流式响应事件为 AgentEvent。

    事件类型：
    - message_start → Usage（input_tokens）
    - content_block_start + text → 开始文本块
    - content_block_start + tool_use → 开始工具调用（记录 id, name）
    - content_block_delta + text_delta → TextDelta
    - content_block_delta + thinking_delta → ThinkingDelta
    - content_block_delta + input_json_delta → 累积工具参数 JSON
    - content_block_stop → 若是 tool_use 块，发出 ToolCall
    - message_delta → Usage（output_tokens）+ stop_reason
    - message_stop → Done
    """
    # 累积工具调用的中间状态：
    # {block_index: {"id": ..., "name": ..., "arguments": ""}}
    pending_tool_calls: dict[int, dict[str, str]] = {}
    # 当前 content block 的类型和 index
    current_block_type: str | None = None
    current_block_index: int | None = None
    # stop_reason 在 message_delta 中传递，message_stop 时发出
    stop_reason = ""

    try:
        while True:
            try:
                event = await asyncio.wait_for(
                    response.__anext__(), timeout=request_timeout
                )
            except StopAsyncIteration:
                break
            except TimeoutError:
                logger.exception("Anthropic 流式响应 stall，等待 event 超时")
                raise ProviderError(
                    "Anthropic 流式响应 stall，等待 event 超时"
                ) from None
            if event.type == "message_start":
                # 初始 usage（input_tokens）
                msg = event.message
                if msg.usage:
                    yield Usage(
                        input_tokens=msg.usage.input_tokens,
                        output_tokens=msg.usage.output_tokens,
                    )

            elif event.type == "content_block_start":
                block = event.content_block
                current_block_type = block.type
                current_block_index = event.index
                # 工具调用开始：记录 id 和 name
                if block.type == "tool_use":
                    pending_tool_calls[event.index] = {
                        "id": block.id,
                        "name": block.name,
                        "arguments": "",
                    }

            elif event.type == "content_block_delta":
                delta = event.delta
                # 文本片段
                if delta.type == "text_delta":
                    yield TextDelta(text=delta.text)
                # 思考过程片段
                elif delta.type == "thinking_delta":
                    yield ThinkingDelta(text=delta.thinking)
                # 工具调用参数 JSON 片段（累积）
                elif (
                    delta.type == "input_json_delta"
                    and current_block_index is not None
                    and current_block_index in pending_tool_calls
                ):
                    pending_tool_calls[current_block_index]["arguments"] += (
                        delta.partial_json
                    )

            elif event.type == "content_block_stop":
                # 工具调用块结束：解析累积的 arguments 并发出 ToolCall
                if current_block_type == "tool_use" and current_block_index is not None:
                    tc_data = pending_tool_calls.get(current_block_index)
                    if tc_data:
                        arguments_str = tc_data["arguments"]
                        if arguments_str:
                            try:
                                arguments = json.loads(arguments_str)
                            except json.JSONDecodeError:
                                try:
                                    arguments = json.loads(repair_json(arguments_str))
                                    logger.warning(
                                        "工具调用参数 JSON 修复成功",
                                        raw=arguments_str[:100],
                                    )
                                except json.JSONDecodeError:
                                    logger.exception(
                                        "工具调用参数 JSON 无法修复",
                                        raw=arguments_str[:200],
                                    )
                                    arguments = {
                                        "_error": "invalid JSON",
                                        "_raw": arguments_str[:500],
                                    }
                        else:
                            arguments = {}
                        yield ToolCall(
                            id=tc_data["id"],
                            name=tc_data["name"],
                            arguments=arguments,
                        )
                current_block_type = None
                current_block_index = None

            elif event.type == "message_delta":
                # stop_reason 和 output_tokens
                delta = event.delta
                if delta and delta.stop_reason:
                    stop_reason = delta.stop_reason
                if event.usage:
                    yield Usage(
                        input_tokens=0,
                        output_tokens=event.usage.output_tokens,
                    )

            elif event.type == "message_stop":
                yield Done(stop_reason=stop_reason or "stop")

    except anthropic.APIError as e:
        logger.exception("Anthropic 流式解析失败")
        raise ProviderError(f"Anthropic 流式解析失败: {e}") from e


async def iter_non_stream_anthropic(response: Any) -> AsyncIterator[AgentEvent]:
    """解析 Anthropic 非流式响应为 AgentEvent。"""
    # usage
    if response.usage:
        yield Usage(
            input_tokens=response.usage.input_tokens,
            output_tokens=response.usage.output_tokens,
        )

    # content blocks
    for block in response.content:
        if block.type == "text":
            yield TextDelta(text=block.text)
        elif block.type == "thinking":
            yield ThinkingDelta(text=getattr(block, "thinking", ""))
        elif block.type == "tool_use":
            # input 已是 dict
            arguments = block.input if isinstance(block.input, dict) else {}
            # 若 input 不是有效 dict（罕见），尝试修复
            if not arguments and hasattr(block, "input"):
                input_str = str(block.input)
                try:
                    arguments = json.loads(input_str)
                except (json.JSONDecodeError, TypeError):
                    try:
                        arguments = json.loads(repair_json(input_str))
                    except (json.JSONDecodeError, TypeError):
                        arguments = {}
            yield ToolCall(
                id=block.id,
                name=block.name,
                arguments=arguments,
            )

    yield Done(stop_reason=response.stop_reason or "stop")


# ============================================================================
# OpenAI 兼容 流解析
# ============================================================================


async def iter_stream_openai(  # noqa: PLR0915
    response: Any,
    request_timeout: float,
) -> AsyncIterator[AgentEvent]:
    """解析 OpenAI 兼容流式响应 chunk 为 AgentEvent。

    - delta.content → TextDelta
    - delta.reasoning_content → ThinkingDelta（thinking 模式）
    - delta.tool_calls → 累积 tool_call，finish_reason="tool_calls" 时发出 ToolCall
    - chunk.usage → Usage
    - choice.finish_reason → Done
    """
    # 累积工具调用的中间状态：{index: {"id": ..., "name": ..., "arguments": ...}}
    # 流式响应中 tool_calls 分多个 chunk 传入，需按 index 累积
    pending_tool_calls: dict[int, dict[str, str]] = {}

    try:
        while True:
            try:
                chunk = await asyncio.wait_for(
                    response.__anext__(), timeout=request_timeout
                )
            except StopAsyncIteration:
                break
            except TimeoutError:
                logger.exception("OpenAI 兼容流式响应 stall，等待 chunk 超时")
                raise ProviderError(
                    "OpenAI 兼容流式响应 stall，等待 chunk 超时"
                ) from None
            # 处理 usage（开启 include_usage 后最后一个 chunk 携带）
            if chunk.usage is not None:
                yield Usage(
                    input_tokens=chunk.usage.prompt_tokens,
                    output_tokens=chunk.usage.completion_tokens,
                )

            if not chunk.choices:
                continue

            choice = chunk.choices[0]
            delta = choice.delta

            # 文本内容
            if delta and delta.content:
                yield TextDelta(text=delta.content)

            # 思考内容（thinking 模式，扩展字段）
            # 兼容：标准 OpenAI 使用 reasoning_content，SenseNova 等使用 reasoning
            if delta:
                reasoning = getattr(delta, "reasoning_content", None) or getattr(delta, "reasoning", None)
                if reasoning:
                    yield ThinkingDelta(text=reasoning)

            # 工具调用累积（分多个 chunk 传入，按 index 累积 id/name/arguments）
            if delta and delta.tool_calls:
                for tc in delta.tool_calls:
                    idx = tc.index if tc.index is not None else 0
                    if idx not in pending_tool_calls:
                        pending_tool_calls[idx] = {
                            "id": "",
                            "name": "",
                            "arguments": "",
                        }
                    if tc.id:
                        pending_tool_calls[idx]["id"] = tc.id
                    if tc.function and tc.function.name:
                        pending_tool_calls[idx]["name"] = tc.function.name
                    if tc.function and tc.function.arguments:
                        pending_tool_calls[idx]["arguments"] += tc.function.arguments

            # 结束原因
            if choice.finish_reason:
                # 工具调用结束：发出完整的 ToolCall 事件
                if choice.finish_reason == "tool_calls":
                    for idx in sorted(pending_tool_calls.keys()):
                        tc_data = pending_tool_calls[idx]
                        # arguments 是 JSON 字符串，需 parse 为 dict
                        arguments_str = tc_data["arguments"]
                        if arguments_str:
                            try:
                                arguments = json.loads(arguments_str)
                            except json.JSONDecodeError:
                                try:
                                    arguments = json.loads(repair_json(arguments_str))
                                    logger.warning(
                                        "工具调用参数 JSON 修复成功",
                                        raw=arguments_str[:100],
                                    )
                                except json.JSONDecodeError:
                                    logger.exception(
                                        "工具调用参数 JSON 无法修复",
                                        raw=arguments_str[:200],
                                    )
                                    arguments = {
                                        "_error": "invalid JSON",
                                        "_raw": arguments_str[:500],
                                    }
                        else:
                            arguments = {}
                        yield ToolCall(
                            id=tc_data["id"],
                            name=tc_data["name"],
                            arguments=arguments,
                        )
                elif choice.finish_reason == "length":
                    yield TextDelta(
                        text="\n[Response truncated due to max_tokens limit. "
                        "Consider using /compact or increasing max_tokens.]"
                    )
                yield Done(stop_reason=choice.finish_reason)
    except openai.APIError as e:
        logger.exception("OpenAI 兼容流式解析失败")
        raise ProviderError(f"OpenAI 兼容流式解析失败: {e}") from e


async def iter_non_stream_openai(response: Any) -> AsyncIterator[AgentEvent]:
    """解析 OpenAI 兼容非流式响应为 AgentEvent。"""
    # usage
    if response.usage:
        yield Usage(
            input_tokens=response.usage.prompt_tokens,
            output_tokens=response.usage.completion_tokens,
        )

    for choice in response.choices:
        msg = choice.message

        # 文本内容
        if msg.content:
            yield TextDelta(text=msg.content)

        # 思考内容
        # 兼容：标准 OpenAI 使用 reasoning_content，SenseNova 等使用 reasoning
        reasoning = getattr(msg, "reasoning_content", None) or getattr(msg, "reasoning", None)
        if reasoning:
            yield ThinkingDelta(text=reasoning)

        # 工具调用
        if msg.tool_calls:
            for tc in msg.tool_calls:
                arguments_str = tc.function.arguments
                if arguments_str:
                    try:
                        arguments = json.loads(arguments_str)
                    except json.JSONDecodeError:
                        try:
                            arguments = json.loads(repair_json(arguments_str))
                            logger.warning(
                                "工具调用参数 JSON 修复成功",
                                raw=arguments_str[:100],
                            )
                        except json.JSONDecodeError:
                            logger.exception(
                                "工具调用参数 JSON 无法修复",
                                raw=arguments_str[:200],
                            )
                            arguments = {
                                "_error": "invalid JSON",
                                "_raw": arguments_str[:500],
                            }
                else:
                    arguments = {}
                yield ToolCall(
                    id=tc.id,
                    name=tc.function.name,
                    arguments=arguments,
                )

        finish_reason = choice.finish_reason or "stop"
        if finish_reason == "length":
            yield TextDelta(
                text="\n[Response truncated due to max_tokens limit. "
                "Consider using /compact or increasing max_tokens.]"
            )
        yield Done(stop_reason=finish_reason)
