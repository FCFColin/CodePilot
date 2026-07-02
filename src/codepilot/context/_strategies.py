"""压缩策略实现和辅助方法。

从 ContextCompressor 中提取的策略函数和辅助函数，供 compressor.py 导入使用。
"""

from __future__ import annotations

import asyncio
import json
from datetime import UTC, datetime
from typing import Any

import structlog

from codepilot.providers.base import BaseProvider, Done, Message, TextDelta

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


# ------------------------------------------------------------------
# 辅助方法
# ------------------------------------------------------------------


def _get_role(msg: Message | dict[str, Any]) -> str:
    """从 Message 对象或 dict 提取 role。"""
    if isinstance(msg, dict):
        return str(msg.get("role", ""))
    return str(getattr(msg, "role", ""))


def _get_content(msg: Message | dict[str, Any]) -> Any:
    """从 Message 对象或 dict 提取 content。"""
    if isinstance(msg, dict):
        return msg.get("content", "")
    return getattr(msg, "content", "")


def _block_to_text(block: Any) -> str | None:
    """将 content list 中的单个 block 转为文本，不是文本 block 时返回 None。"""
    if isinstance(block, str):
        return block
    if isinstance(block, dict):
        text = block.get("text") or block.get("content")
        if isinstance(text, str):
            return text
        if isinstance(text, list):
            return _content_to_text(text)
        if block.get("type"):
            return f"[{block.get('type')}]"
    return None


def _content_to_text(content: Any) -> str:
    """将 content（str 或 list）转为纯文本。"""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for block in content:
            text = _block_to_text(block)
            if text is not None:
                parts.append(text)
        return "\n".join(parts)
    if content is None:
        return ""
    return str(content)


def _messages_to_text(messages: list[Message]) -> str:
    """将消息列表转为可读文本（用于喂给 LLM 压缩）。"""
    lines: list[str] = []
    for msg in messages:
        role = _get_role(msg)
        content = _get_content(msg)
        text = _content_to_text(content)
        lines.append(f"[{role}]: {text}")
    return "\n\n".join(lines)


def _is_tool_output(content: Any) -> bool:
    """判断 content 是否为工具输出（含 "Result:" 或大段命令输出）。

    判定规则：
    - content 为 str 且包含 "Result:" 标记
    - content 为 list 且任一 block 含 "Result:"
    - content 为 str 且较长（> 500 字符，视为大段命令输出）
    """
    if isinstance(content, str):
        if "Result:" in content:
            return True
        return len(content) > 500
    if isinstance(content, list):
        for block in content:
            if isinstance(block, str):
                if "Result:" in block or len(block) > 500:
                    return True
            elif isinstance(block, dict):
                text = block.get("text") or block.get("content")
                if isinstance(text, str) and ("Result:" in text or len(text) > 500):
                    return True
        return False
    return False


def _truncate_large_tool_results(
    messages: list[Message],
    max_single_result_tokens: int = 2000,
) -> list[Message]:
    """截断超大工具结果，保留前后部分。

    返回新列表，不修改输入。对 role="tool" 且 content 字符长度超过
    max_single_result_tokens*4 的消息，保留前 20 行和后 10 行，
    中间用截断标记替代。
    """
    result: list[Message] = []
    for msg in messages:
        if _get_role(msg) == "tool":
            content = _get_content(msg)
            if isinstance(content, str) and len(content) > max_single_result_tokens * 4:
                lines = content.split("\n")
                if len(lines) > 30:
                    head = "\n".join(lines[:20])
                    tail = "\n".join(lines[-10:])
                    truncated_content = (
                        f"{head}\n[... {len(lines) - 30} lines truncated ...]\n{tail}"
                    )
                    if isinstance(msg, dict):
                        result.append({**msg, "content": truncated_content})  # type: ignore[arg-type]
                    else:
                        result.append(Message(role=msg.role, content=truncated_content))
                    continue
        result.append(msg)
    return result


# ------------------------------------------------------------------
# 策略实现
# ------------------------------------------------------------------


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


def _compress_truncate(compressible: list[Message], token_counter: Any) -> str:
    """truncate 策略：丢弃可压缩区，生成简短摘要。"""
    n_messages = len(compressible)
    tokens = token_counter.count_messages(compressible)
    return f"[Earlier conversation truncated: {n_messages} messages, {tokens} tokens]"


async def _compress_hybrid(
    compressible: list[Message],
    provider: BaseProvider | None,
    token_counter: Any,
) -> str:
    """hybrid 策略：工具输出截断 + 对话部分 summary/truncate。

    优先压缩顺序：文件内容 > 命令输出 > 对话历史。
    先截断超大工具结果，再对剩余对话做 summary/truncate。
    """
    # 第零步：截断超大工具结果（>2000 tokens 的单条结果）
    truncated_list = _truncate_large_tool_results(compressible)

    # 第一步：对工具输出/大段命令输出做截断，得到精简后的消息列表
    truncated_messages: list[Message] = []
    truncated_summary_parts: list[str] = []
    for msg in truncated_list:
        content = _get_content(msg)
        if _is_tool_output(content):
            # 工具输出：截断为简短标记
            tokens = token_counter.count_message(msg)
            truncated_summary_parts.append(f"[Tool output truncated: {tokens} tokens]")
        else:
            truncated_messages.append(msg)

    # 第二步：对剩余对话部分用 summary（provider 可用）或 truncate
    if truncated_messages:
        if provider is not None:
            conversation_summary = await _compress_summary(
                truncated_messages, provider, token_counter
            )
        else:
            conversation_summary = _compress_truncate(truncated_messages, token_counter)
    else:
        conversation_summary = ""

    # 合并摘要
    parts: list[str] = []
    if truncated_summary_parts:
        parts.append("\n".join(truncated_summary_parts))
    if conversation_summary:
        parts.append(conversation_summary)
    return "\n\n".join(parts)


# ------------------------------------------------------------------
# 历史写入
# ------------------------------------------------------------------


async def _append_history(
    messages: list[Message],
    history_file: str,
) -> None:
    """将完整历史追加写入 history_file（JSONL 格式）。

    用 asyncio.to_thread 包装同步文件操作。
    每行：{"timestamp": ..., "role": ..., "content": ...}
    """
    if not messages:
        return

    # 预先构造行数据（避免在子线程访问对象属性时引发问题）
    lines: list[str] = []
    now = datetime.now(UTC).isoformat()
    for msg in messages:
        role = _get_role(msg)
        content = _get_content(msg)
        # content 序列化为字符串（list/dict 转 JSON 字符串）
        if isinstance(content, list | dict):
            content_str = json.dumps(content, ensure_ascii=False)
        elif content is None:
            content_str = ""
        else:
            content_str = str(content)
        record = {
            "timestamp": now,
            "role": role,
            "content": content_str,
        }
        lines.append(json.dumps(record, ensure_ascii=False))

    await asyncio.to_thread(_write_lines, lines, history_file)


def _write_lines(lines: list[str], history_file: str) -> None:
    """同步写入 JSONL 文件（追加模式）。"""
    try:
        with open(history_file, "a", encoding="utf-8") as f:
            for line in lines:
                f.write(line + "\n")
    except OSError as exc:
        # 写入失败时记录日志，不阻塞压缩主流程
        logger.warning(
            "历史文件写入失败",
            history_file=history_file,
            error=str(exc),
        )
