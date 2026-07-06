"""Browser 自动化子包。

提供 BrowserSession（playwright 浏览器会话管理）。
playwright 不可用时降级到错误提示。
"""

from codepilot.browser.session import BrowserSession

__all__ = ["BrowserSession"]
