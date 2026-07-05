"""Shared helper functions for compression strategies."""

from __future__ import annotations

from typing import Any

from codepilot.providers.base import Message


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
