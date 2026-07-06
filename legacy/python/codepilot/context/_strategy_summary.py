"""Summary compression strategy (LLM-based)."""

from __future__ import annotations

from typing import Any

import structlog

from codepilot.providers.base import BaseProvider, Done, Message, TextDelta

from codepilot.context._strategy_helpers import _messages_to_text
from codepilot.context._strategy_truncate import _compress_truncate

logger = structlog.get_logger(__name__)

# 摘要提示模板：要求 LLM 保留关键信息并按结构化格式输出
_SUMMARY_PROMPT = """\
Please compress the following conversation history into a structured summary.
You MUST preserve:
- All file paths mentioned
- All function/class/variable names
- All error messages and their resolutions
- Design decisions and their rationale
- Current task progress and status
- Key tool call results

Format your summary as:
## CONTEXT
[What was being worked on]

## KEY ACTIONS TAKEN
[Tools used, code written, files modified]

## OUTCOMES
[Results achieved, errors fixed, tests passed/failed]

## CURRENT STATE
[Where we are now, what's pending]

## IMPORTANT REFERENCES
[File paths, function names, config values to remember]
"""


async def _compress_summary(
    compressible: list[Message],
    provider: BaseProvider | None,
    token_counter: Any,
) -> str:
    """summary 策略：调用 provider 生成结构化摘要。

    provider 不可用时回退到 truncate。
    """
    if provider is None:
        logger.debug("provider 不可用，summary 回退到 truncate")
        return _compress_truncate(compressible, token_counter)

    # 构造给 LLM 的对话文本
    conversation_text = _messages_to_text(compressible)
    prompt_content = (
        _SUMMARY_PROMPT + "\n\nConversation to compress:\n\n" + conversation_text
    )

    # 构造单轮请求消息
    request_messages = [Message(role="user", content=prompt_content)]

    # 调用 provider.chat 收集文本响应
    summary_parts: list[str] = []
    try:
        async for event in provider.chat(
            request_messages,
            tools=None,
            system_prompt="",
            stream=True,
        ):
            if isinstance(event, TextDelta):
                summary_parts.append(event.text)
            elif isinstance(event, Done):
                # 异常结束时停止
                if event.stop_reason.startswith("error"):
                    logger.warning(
                        "provider 返回错误，summary 回退到 truncate",
                        stop_reason=event.stop_reason,
                    )
                    return _compress_truncate(compressible, token_counter)
                break
    except Exception as exc:
        # provider 调用失败时回退到 truncate
        logger.warning(
            "provider 调用失败，summary 回退到 truncate",
            error=str(exc),
        )
        return _compress_truncate(compressible, token_counter)

    summary = "".join(summary_parts).strip()
    if not summary:
        # 空摘要回退到 truncate
        logger.debug("summary 为空，回退到 truncate")
        return _compress_truncate(compressible, token_counter)
    return summary
