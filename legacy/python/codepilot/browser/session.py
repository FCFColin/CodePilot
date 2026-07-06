"""Browser 会话管理器。

使用 playwright 作为浏览器自动化引擎，支持 navigate/click/type/screenshot/
scroll/evaluate 等操作。
playwright 不可用时所有操作返回错误提示。

参考：cline（Puppeteer-core + 截图 + 远程）、langcli（Computer Use）。
"""

from __future__ import annotations

import base64
import time
from typing import Any

import structlog

logger = structlog.get_logger(__name__)

# playwright 可选依赖
_PLAYWRIGHT_AVAILABLE = False
try:
    from playwright.async_api import async_playwright, Browser, Page

    _PLAYWRIGHT_AVAILABLE = True
except Exception as e:  # pragma: no cover
    logger.debug("playwright 不可用，Browser 功能将降级", error=str(e))

# 截图最大尺寸（像素宽度）
_MAX_SCREENSHOT_WIDTH = 1280
# 默认超时（毫秒）
_DEFAULT_TIMEOUT = 30000


class BrowserSession:
    """浏览器会话管理器。

    管理 playwright 浏览器连接、页面操作和截图。
    playwright 不可用时所有操作返回错误。

    Attributes:
        session_start_time: 会话开始时间。
        action_count: 已执行的操作数。
    """

    def __init__(
        self,
        headless: bool = True,
        browser_type: str = "chromium",
    ) -> None:
        """初始化 BrowserSession。

        Args:
            headless: 是否使用无头模式。
            browser_type: 浏览器类型（chromium/firefox/webkit）。
        """
        self._headless = headless
        self._browser_type = browser_type
        self._playwright: Any | None = None
        self._browser: Any | None = None
        self._page: Any | None = None
        self._available = _PLAYWRIGHT_AVAILABLE
        self.session_start_time: float = 0.0
        self.action_count: int = 0

        if not self._available:
            logger.info(
                "BrowserSession 初始化：playwright 不可用，Browser 功能将降级",
            )

    @property
    def available(self) -> bool:
        """返回 Browser 功能是否可用。"""
        return self._available

    async def _ensure_browser(self) -> bool:
        """确保浏览器已启动。"""
        if not self._available:
            return False
        if self._page is not None:
            return True
        try:
            self._playwright = await async_playwright().start()
            browser_launcher = getattr(self._playwright, self._browser_type)
            self._browser = await browser_launcher.launch(headless=self._headless)
            self._page = await self._browser.new_page()
            self._page.set_default_timeout(_DEFAULT_TIMEOUT)
            self.session_start_time = time.time()
            logger.info(
                "浏览器已启动",
                browser_type=self._browser_type,
                headless=self._headless,
            )
            return True
        except Exception as e:
            logger.warning("浏览器启动失败", error=str(e))
            return False

    async def navigate(self, url: str) -> str:
        """导航到指定 URL。

        Args:
            url: 目标 URL。

        Returns:
            操作结果描述。
        """
        if not await self._ensure_browser():
            return "错误: playwright 不可用。请安装: pip install playwright && playwright install"
        self.action_count += 1
        try:
            response = await self._page.goto(url)
            status = response.status if response else "unknown"
            title = await self._page.title()
            logger.info("导航完成", url=url[:200], status=status)
            return f"已导航到 {url}\n状态码: {status}\n页面标题: {title}"
        except Exception as e:
            logger.warning("导航失败", url=url[:200], error=str(e))
            return f"导航失败: {e}"

    async def click(self, selector: str) -> str:
        """点击页面元素。

        Args:
            selector: CSS 选择器。

        Returns:
            操作结果描述。
        """
        if not await self._ensure_browser():
            return "错误: playwright 不可用"
        self.action_count += 1
        try:
            await self._page.click(selector)
            logger.info("点击完成", selector=selector)
            return f"已点击元素: {selector}"
        except Exception as e:
            return f"点击失败: {e}"

    async def type_text(self, selector: str, text: str) -> str:
        """在输入框中输入文本。

        Args:
            selector: CSS 选择器。
            text: 要输入的文本。

        Returns:
            操作结果描述。
        """
        if not await self._ensure_browser():
            return "错误: playwright 不可用"
        self.action_count += 1
        try:
            await self._page.fill(selector, text)
            logger.info("输入完成", selector=selector, text_len=len(text))
            return f"已在 {selector} 中输入 {len(text)} 个字符"
        except Exception as e:
            return f"输入失败: {e}"

    async def screenshot(self, full_page: bool = False) -> str:
        """截取页面截图。

        Args:
            full_page: 是否截取整个页面。

        Returns:
            Base64 编码的 WebP 截图数据。
        """
        if not await self._ensure_browser():
            return "错误: playwright 不可用"
        self.action_count += 1
        try:
            screenshot_bytes = await self._page.screenshot(
                type="jpeg",
                quality=80,
                full_page=full_page,
            )
            encoded = base64.b64encode(screenshot_bytes).decode("ascii")
            logger.info(
                "截图完成",
                full_page=full_page,
                size_bytes=len(screenshot_bytes),
            )
            return f"data:image/jpeg;base64,{encoded}"
        except Exception as e:
            return f"截图失败: {e}"

    async def scroll(self, direction: str = "down", amount: int = 500) -> str:
        """滚动页面。

        Args:
            direction: 滚动方向（up/down）。
            amount: 滚动像素量。

        Returns:
            操作结果描述。
        """
        if not await self._ensure_browser():
            return "错误: playwright 不可用"
        self.action_count += 1
        try:
            sign = -1 if direction == "up" else 1
            await self._page.evaluate(
                f"window.scrollBy(0, {sign * amount})"
            )
            logger.info("滚动完成", direction=direction, amount=amount)
            return f"已向{direction}滚动 {amount} 像素"
        except Exception as e:
            return f"滚动失败: {e}"

    async def evaluate(self, expression: str) -> str:
        """在页面中执行 JavaScript 表达式。

        Args:
            expression: JavaScript 表达式。

        Returns:
            执行结果。
        """
        if not await self._ensure_browser():
            return "错误: playwright 不可用"
        self.action_count += 1
        try:
            result = await self._page.evaluate(expression)
            logger.info("JS 执行完成", expr_len=len(expression))
            return str(result)
        except Exception as e:
            return f"JS 执行失败: {e}"

    async def get_text(self, selector: str = "body") -> str:
        """获取页面文本内容。

        Args:
            selector: CSS 选择器，默认为 body。

        Returns:
            页面文本内容。
        """
        if not await self._ensure_browser():
            return "错误: playwright 不可用"
        self.action_count += 1
        try:
            text = await self._page.inner_text(selector)
            # 限制返回长度
            if len(text) > 10000:
                text = text[:10000] + "\n... (内容已截断)"
            return text
        except Exception as e:
            return f"获取文本失败: {e}"

    async def close(self) -> None:
        """关闭浏览器会话。"""
        if self._page is not None:
            try:
                await self._page.close()
            except Exception:
                pass
            self._page = None
        if self._browser is not None:
            try:
                await self._browser.close()
            except Exception:
                pass
            self._browser = None
        if self._playwright is not None:
            try:
                await self._playwright.stop()
            except Exception:
                pass
            self._playwright = None
        logger.info("浏览器会话已关闭", actions=self.action_count)


__all__ = ["BrowserSession"]
