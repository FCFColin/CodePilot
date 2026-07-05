"""用户询问工具 QuestionTool。

当 Agent 遇到歧义或需要用户决策时，通过此工具向用户提问。
支持多选项选择和自由文本输入两种模式。

参考：langcli（AskUserQuestionTool + 多选项 + 延迟阻塞）、
      cline（ask_question + 预设启用/禁用）。
"""

from __future__ import annotations

import asyncio
from typing import Any, Protocol, runtime_checkable

import structlog
from pydantic import BaseModel, Field

from codepilot_tools._impl._formatting import ToolPolicy
from codepilot_tools._base import BaseTool
from codepilot_tools.registry import ToolResult

logger = structlog.get_logger(__name__)


@runtime_checkable
class QuestionHandler(Protocol):
    """用户提问处理器协议。"""

    async def ask(
        self,
        question: str,
        options: list[str] | None = None,
        allow_free_text: bool = True,
    ) -> str:
        """向用户提问并等待回答。

        Args:
            question: 问题文本。
            options: 可选的选项列表（如果提供，用户可选择或输入自由文本）。
            allow_free_text: 是否允许自由文本输入。

        Returns:
            用户的回答。
        """
        ...


class _DefaultQuestionHandler:
    """默认提问处理器：使用 input() 读取用户输入。"""

    async def ask(
        self,
        question: str,
        options: list[str] | None = None,
        allow_free_text: bool = True,
    ) -> str:
        # 渲染选项
        if options:
            print(f"\n{question}")
            for i, opt in enumerate(options, 1):
                print(f"  {i}. {opt}")
            if allow_free_text:
                hint = "输入选项编号或自定义回答"
            else:
                hint = "输入选项编号"
            raw = await asyncio.to_thread(input, f"\n{hint} > ")
            raw = raw.strip()
            # 尝试匹配编号
            if raw.isdigit():
                idx = int(raw) - 1
                if 0 <= idx < len(options):
                    return options[idx]
            # 如果允许自由文本，返回原始输入
            if allow_free_text and raw:
                return raw
            # 不允许自由文本但输入无效，返回第一个选项
            if not allow_free_text and options:
                return options[0]
            return raw or (options[0] if options else "")
        else:
            return await asyncio.to_thread(input, f"\n{question}\n> ")


class QuestionParams(BaseModel):
    """question 工具参数模型。"""

    question: str = Field(
        description="向用户提出的问题文本。应清晰、具体，便于用户理解并做出决策。"
    )
    options: list[str] | None = Field(
        default=None,
        description="可选的选项列表。提供时用户可选择编号或输入自定义回答。",
    )
    allow_free_text: bool = Field(
        default=True,
        description="是否允许用户输入自由文本而非选择选项。默认 True。",
    )


class QuestionTool(BaseTool):
    """向用户提问工具。

    当 Agent 遇到歧义、需要用户决策或确认时调用此工具。
    工具执行时会阻塞等待用户回答，回答内容作为工具结果返回给 LLM。
    """

    name = "question"
    params_model = QuestionParams
    prompt_file = "question.md"
    readonly = True
    default_tool_policy = ToolPolicy.ALLOWED_WITHOUT_PERMISSION
    description = (
        "向用户提出问题并等待回答。支持多选项选择和自由文本输入两种模式。"
        "当遇到歧义、需要用户决策或确认时使用此工具，而非猜测用户意图。"
    )

    def __init__(self, question_handler: QuestionHandler | None = None) -> None:
        self._handler: QuestionHandler = question_handler or _DefaultQuestionHandler()

    async def _execute(
        self,
        arguments: dict[str, Any],
        sandbox: Any | None = None,
        approval: Any | None = None,
    ) -> ToolResult:
        question = arguments.get("question", "")
        options = arguments.get("options")
        allow_free_text = arguments.get("allow_free_text", True)

        if not question or not question.strip():
            return ToolResult.fail("question parameter is required and must not be empty")

        try:
            answer = await self._handler.ask(question, options, allow_free_text)
        except (KeyboardInterrupt, EOFError):
            logger.info("用户中断了提问", question=question[:100])
            return ToolResult.fail("用户中断了提问")
        except Exception as e:
            logger.exception("提问失败", error=str(e))
            return ToolResult.fail(f"question failed: {e}")

        if not answer or not answer.strip():
            return ToolResult.ok("（用户未提供回答）")

        logger.info(
            "用户回答了提问",
            question_length=len(question),
            answer_length=len(answer),
            has_options=options is not None,
        )
        return ToolResult.ok(f"用户回答: {answer}")


__all__ = ["QuestionHandler", "QuestionTool"]
