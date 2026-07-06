"""Browser 自动化工具。

提供 browser_action 工具，支持 navigate/click/type/screenshot/scroll/
evaluate/get_text 操作。
依赖 BrowserSession（playwright 可选依赖），不可用时返回降级提示。

参考：cline（Puppeteer-core + 截图 + 远程）、langcli（Computer Use）。
"""

from __future__ import annotations

from typing import Any, Protocol, runtime_checkable

import structlog
from pydantic import BaseModel, Field

from codepilot_tools._base import BaseTool
from codepilot_tools._impl._formatting import ToolPolicy
from codepilot_tools.registry import ToolResult

logger = structlog.get_logger(__name__)


@runtime_checkable
class BrowserSessionProtocol(Protocol):
    """浏览器会话协议，BrowserSession 实现此协议。"""

    @property
    def available(self) -> bool: ...

    async def navigate(self, url: str) -> str: ...

    async def click(self, selector: str) -> str: ...

    async def type_text(self, selector: str, text: str) -> str: ...

    async def screenshot(self, full_page: bool = False) -> str: ...

    async def scroll(self, direction: str = "down", amount: int = 500) -> str: ...

    async def evaluate(self, expression: str) -> str: ...

    async def get_text(self, selector: str = "body") -> str: ...


# 支持的操作类型
_ACTIONS = {
    "navigate", "click", "type", "screenshot",
    "scroll", "evaluate", "get_text",
}


class BrowserActionParams(BaseModel):
    """browser_action 工具参数。"""

    action: str = Field(
        description=(
            "浏览器操作类型。可选值: "
            "navigate（导航到URL）、click（点击元素）、"
            "type（输入文本）、screenshot（截图）、"
            "scroll（滚动页面）、evaluate（执行JS）、"
            "get_text（获取页面文本）"
        )
    )
    url: str | None = Field(
        default=None,
        description="目标 URL（action=navigate 时必填）",
    )
    selector: str | None = Field(
        default=None,
        description="CSS 选择器（action=click/type/get_text 时必填）",
    )
    text: str | None = Field(
        default=None,
        description="要输入的文本（action=type 时必填）",
    )
    expression: str | None = Field(
        default=None,
        description="JavaScript 表达式（action=evaluate 时必填）",
    )
    direction: str = Field(
        default="down",
        description="滚动方向（action=scroll 时使用，up 或 down）",
    )
    amount: int = Field(
        default=500,
        description="滚动像素量（action=scroll 时使用）",
    )
    full_page: bool = Field(
        default=False,
        description="是否截取整页（action=screenshot 时使用）",
    )


class BrowserActionTool(BaseTool):
    """浏览器自动化操作工具。

    支持 navigate/click/type/screenshot/scroll/evaluate/get_text 操作。
    依赖 BrowserSession（playwright 可选依赖）。
    """

    name = "browser_action"
    params_model = BrowserActionParams
    readonly = False
    default_tool_policy = ToolPolicy.ALLOWED_WITH_PERMISSION
    description = (
        "执行浏览器自动化操作。支持导航、点击、输入、截图、滚动、"
        "执行JavaScript和获取页面文本。"
        "需要先安装 playwright: pip install playwright && playwright install"
    )

    def __init__(self, browser_session: BrowserSessionProtocol | None = None) -> None:
        self._session = browser_session

    async def _execute(
        self,
        arguments: dict[str, Any],
        sandbox: Any | None = None,
        approval: Any | None = None,
    ) -> ToolResult:
        if self._session is None or not self._session.available:
            return ToolResult.fail(
                "Browser 功能不可用（playwright 未安装）。"
                "请安装: pip install playwright && playwright install"
            )

        action = arguments.get("action", "").lower()
        if action not in _ACTIONS:
            return ToolResult.fail(
                f"不支持的操作: {action}。可选: {', '.join(sorted(_ACTIONS))}"
            )

        try:
            if action == "navigate":
                url = arguments.get("url")
                if not url:
                    return ToolResult.fail("action=navigate 需要提供 url 参数")
                result = await self._session.navigate(url)
            elif action == "click":
                selector = arguments.get("selector")
                if not selector:
                    return ToolResult.fail("action=click 需要提供 selector 参数")
                result = await self._session.click(selector)
            elif action == "type":
                selector = arguments.get("selector")
                text = arguments.get("text")
                if not selector or text is None:
                    return ToolResult.fail("action=type 需要 selector 和 text 参数")
                result = await self._session.type_text(selector, text)
            elif action == "screenshot":
                full_page = arguments.get("full_page", False)
                result = await self._session.screenshot(full_page=full_page)
            elif action == "scroll":
                direction = arguments.get("direction", "down")
                amount = arguments.get("amount", 500)
                result = await self._session.scroll(direction=direction, amount=amount)
            elif action == "evaluate":
                expression = arguments.get("expression")
                if not expression:
                    return ToolResult.fail("action=evaluate 需要 expression 参数")
                result = await self._session.evaluate(expression)
            elif action == "get_text":
                selector = arguments.get("selector", "body")
                result = await self._session.get_text(selector=selector)

            # 截图结果包含 base64 数据，标记为图片
            if isinstance(result, str) and result.startswith("data:image"):
                return ToolResult.ok("截图已完成（base64 格式）", screenshot=result)

            if result.startswith("错误:") or result.endswith("失败"):
                return ToolResult.fail(result)

            return ToolResult.ok(result)
        except Exception as e:
            logger.exception("browser_action 执行失败", action=action)
            return ToolResult.fail(f"browser_action 失败: {e}")


__all__ = ["BrowserActionTool"]
