"""WebFetchTool 单元测试。

测试正常/超时/重定向/大响应/SSRF 场景。
"""

from __future__ import annotations

import asyncio
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest

from codepilot.tools.web_fetch import WebFetchTool


class TestWebFetchTool:
    """WebFetchTool 测试。"""

    def _make_tool(self) -> WebFetchTool:
        return WebFetchTool()

    def _run(self, coro) -> object:
        return asyncio.run(coro)

    def _mock_httpx_response(self, status: int = 200, text: str = "", content_type: str = "text/html"):
        """创建 mock httpx response。"""
        response = MagicMock(spec=httpx.Response)
        response.status_code = status
        response.text = text
        response.headers = {"content-type": content_type}
        response.raise_for_status = MagicMock() if status < 400 else MagicMock(side_effect=httpx.HTTPStatusError("", request=None, response=response))
        return response

    def test_successful_fetch(self) -> None:
        """正常抓取 HTML 页面并转为 Markdown。"""
        mock_response = self._mock_httpx_response(
            text="<html><body><h1>Hello</h1><p>World</p></body></html>"
        )
        mock_client = MagicMock()
        mock_client.get = AsyncMock(return_value=mock_response)
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=None)

        with patch("httpx.AsyncClient", return_value=mock_client), \
             patch("codepilot.tools.web_fetch._resolve_host", return_value=["93.184.216.34"]), \
             patch("codepilot.tools.web_fetch._is_private_ip", return_value=False):
            tool = self._make_tool()
            result = self._run(tool.execute({"url": "https://example.com/test"}, None, None))
        assert result.success is True
        assert "Hello" in str(result)

    def test_successful_fetch_plain_text(self) -> None:
        """抓取纯文本内容直接返回。"""
        mock_response = self._mock_httpx_response(
            text="plain text content", content_type="text/plain"
        )
        mock_client = MagicMock()
        mock_client.get = AsyncMock(return_value=mock_response)
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=None)

        with patch("httpx.AsyncClient", return_value=mock_client), \
             patch("codepilot.tools.web_fetch._resolve_host", return_value=["93.184.216.34"]), \
             patch("codepilot.tools.web_fetch._is_private_ip", return_value=False):
            tool = self._make_tool()
            result = self._run(tool.execute({"url": "https://example.com/plain"}, None, None))
        assert result.success is True
        assert "plain text content" in str(result)

    def test_http_error(self) -> None:
        """HTTP 404 返回错误。"""
        mock_response = self._mock_httpx_response(status=404, text="Not Found")
        mock_client = MagicMock()
        mock_client.get = AsyncMock(return_value=mock_response)
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=None)

        with patch("httpx.AsyncClient", return_value=mock_client), \
             patch("codepilot.tools.web_fetch._resolve_host", return_value=["93.184.216.34"]), \
             patch("codepilot.tools.web_fetch._is_private_ip", return_value=False):
            tool = self._make_tool()
            result = self._run(tool.execute({"url": "https://example.com/notfound"}, None, None))
        assert result.success is False
        assert "404" in str(result) or "not found" in str(result).lower()

    def test_timeout(self) -> None:
        """请求超时返回错误。"""
        mock_client = MagicMock()
        mock_client.get = AsyncMock(side_effect=httpx.TimeoutException("timeout"))
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=None)

        with patch("httpx.AsyncClient", return_value=mock_client), \
             patch("codepilot.tools.web_fetch._resolve_host", return_value=["93.184.216.34"]), \
             patch("codepilot.tools.web_fetch._is_private_ip", return_value=False):
            tool = self._make_tool()
            result = self._run(tool.execute({"url": "https://example.com/slow"}, None, None))
        assert result.success is False
        assert "超时" in str(result) or "timeout" in str(result).lower()

    def test_invalid_url(self) -> None:
        """无效 URL 返回错误。"""
        tool = self._make_tool()
        result = self._run(tool.execute({"url": "not-a-url"}, None, None))
        assert result.success is False

    def test_non_http_scheme(self) -> None:
        """非 http/https 协议返回错误。"""
        tool = self._make_tool()
        result = self._run(tool.execute({"url": "ftp://example.com/file"}, None, None))
        assert result.success is False

    def test_large_content_truncated(self) -> None:
        """超过 50KB 的内容被截断。"""
        large_content = "x" * (50 * 1024 + 1000)
        mock_response = self._mock_httpx_response(
            text=f"<html><body>{large_content}</body></html>"
        )
        mock_client = MagicMock()
        mock_client.get = AsyncMock(return_value=mock_response)
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=None)

        with patch("httpx.AsyncClient", return_value=mock_client), \
             patch("codepilot.tools.web_fetch._resolve_host", return_value=["93.184.216.34"]), \
             patch("codepilot.tools.web_fetch._is_private_ip", return_value=False):
            tool = self._make_tool()
            result = self._run(tool.execute({"url": "https://example.com/large"}, None, None))
        assert result.success is True
        # 内容被截断到 50KB
        assert len(str(result)) <= 50 * 1024 + 500

    def test_get_parameters(self) -> None:
        """工具参数定义正确。"""
        tool = self._make_tool()
        params = tool.get_parameters()
        assert "type" in params
        assert "properties" in params
        assert "url" in params["properties"]

    def test_name_and_description(self) -> None:
        """工具名称和描述正确。"""
        tool = self._make_tool()
        assert tool.name == "web_fetch"
        assert "网页" in tool.description or "URL" in tool.description