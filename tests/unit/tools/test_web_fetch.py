"""WebFetchTool 单元测试。

覆盖 SSRF 防护（localhost、内网 IP、端口白名单）、重定向安全、
空 URL 拒绝、无效 URL 格式拒绝。
"""

from __future__ import annotations

from unittest.mock import AsyncMock, patch

from codepilot.tools.registry import ToolResult
from codepilot.tools._impl.web_fetch import WebFetchTool


class TestWebFetchSSRFExtended:
    """WebFetchTool SSRF 防护扩展测试：localhost、内网 IP、端口、重定向。"""

    async def test_localhost_url_blocked(self) -> None:
        """localhost URL 被 SSRF 防护拦截。"""
        tool = WebFetchTool()
        with patch(
            "codepilot.tools._impl.web_fetch._resolve_host",
            return_value=["127.0.0.1"],
        ):
            result = await tool.execute({"url": "http://localhost/"})
        assert not result.success
        assert "内网" in result.error or "保留" in result.error

    async def test_internal_ip_blocked(self) -> None:
        """内网 IP（192.168.x.x）被 SSRF 防护拦截。"""
        tool = WebFetchTool()
        with patch(
            "codepilot.tools._impl.web_fetch._resolve_host",
            return_value=["192.168.1.1"],
        ):
            result = await tool.execute({"url": "http://192.168.1.1/"})
        assert not result.success
        assert "内网" in result.error or "保留" in result.error

    async def test_port_22_blocked(self) -> None:
        """非 HTTP 端口（22）被端口白名单拦截。"""
        tool = WebFetchTool()
        result = await tool.execute({"url": "http://example.com:22/"})
        assert not result.success
        assert "端口" in result.error

    async def test_redirect_to_file_protocol_not_followed(self) -> None:
        """重定向到 file:// 协议不被跟随（follow_redirects=False）。"""
        tool = WebFetchTool()
        mock_response = AsyncMock()
        mock_response.status_code = 302
        mock_response.headers = {
            "content-type": "text/html",
            "location": "file:///etc/passwd",
        }
        mock_response.text = "<html>redirect</html>"
        mock_response.url = "http://example.com/redirect"
        mock_response.raise_for_status = lambda: None

        with (
            patch(
                "codepilot.tools._impl.web_fetch.httpx.AsyncClient",
            ) as mock_client,
            patch(
                "codepilot.tools._impl.web_fetch._resolve_host",
                return_value=["1.2.3.4"],
            ),
            patch(
                "codepilot.tools._impl.web_fetch._is_private_ip",
                return_value=False,
            ),
        ):
            instance = mock_client.return_value
            instance.__aenter__ = AsyncMock(return_value=instance)
            instance.__aexit__ = AsyncMock(return_value=False)
            instance.get = AsyncMock(return_value=mock_response)

            result = await tool.execute({"url": "http://example.com/redirect"})

        # follow_redirects=False，不跟随重定向，直接返回 302 响应
        assert result.success
        assert "302" in result.data
        # 不应包含 file:// 内容
        assert "root:" not in result.data

    async def test_empty_url_rejected(self) -> None:
        """空 URL 被拒绝。"""
        tool = WebFetchTool()
        result = await tool.execute({"url": ""})
        assert not result.success
        assert "http://" in result.error

    async def test_invalid_url_format_rejected(self) -> None:
        """无效 URL 格式被拒绝。"""
        tool = WebFetchTool()
        result = await tool.execute({"url": "not a url"})
        assert not result.success
        assert "http://" in result.error
