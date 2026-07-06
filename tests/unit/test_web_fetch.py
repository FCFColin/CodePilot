from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock, patch

import httpx

from codepilot.security.ssrf import SSRFProtectionError
from codepilot.tools._impl.web_fetch import WebFetchTool, _PinnedDNSResolver

_EXAMPLE_DOT_COM_IP = "93.184.216.34"
_EXAMPLE_DOT_COM = "example.com"


class TestPinnedDNSResolver:
    async def test_ipv4_pins_correctly(self) -> None:
        mock_transport = AsyncMock()
        resolver = _PinnedDNSResolver(
            pinned_ip=_EXAMPLE_DOT_COM_IP,
            hostname=_EXAMPLE_DOT_COM,
            port=443,
            transport=mock_transport,
        )
        request = httpx.Request("GET", "https://example.com/path")
        await resolver.handle_async_request(request)
        called_request = mock_transport.handle_async_request.call_args[0][0]
        assert _EXAMPLE_DOT_COM_IP in str(called_request.url)
        assert _EXAMPLE_DOT_COM in called_request.headers.get("host", "").lower()

    async def test_ipv6_pins_with_brackets(self) -> None:
        mock_transport = AsyncMock()
        resolver = _PinnedDNSResolver(
            pinned_ip="::1",
            hostname="localhost",
            port=443,
            transport=mock_transport,
        )
        request = httpx.Request("GET", "https://localhost/")
        await resolver.handle_async_request(request)
        called_request = mock_transport.handle_async_request.call_args[0][0]
        assert "[::1]" in str(called_request.url)

    async def test_close_transport(self) -> None:
        mock_transport = AsyncMock()
        resolver = _PinnedDNSResolver(
            pinned_ip=_EXAMPLE_DOT_COM_IP,
            hostname=_EXAMPLE_DOT_COM,
            port=443,
            transport=mock_transport,
        )
        await resolver.aclose()
        mock_transport.aclose.assert_awaited_once()


def _make_mock_response(
    status_code: int = 200,
    text: str = "",
    content_type: str = "text/html",
    url_str: str = "http://example.com/",
) -> MagicMock:
    mock = MagicMock()
    mock.status_code = status_code
    mock.text = text
    mock.headers = {"content-type": content_type}
    mock.url = httpx.URL(url_str)
    mock.raise_for_status = MagicMock()
    return mock


def _make_mock_client(mock_response: MagicMock) -> AsyncMock:
    mock_client = AsyncMock()
    mock_client.__aenter__.return_value = mock_client
    mock_client.get.return_value = mock_response
    return mock_client


class TestURLValidation:
    async def test_url_too_long(self) -> None:
        tool = WebFetchTool()
        long_url = "http://example.com/" + "a" * 2048
        result = await tool._execute({"url": long_url})
        assert not result.success
        assert "URL 过长" in result.error

    async def test_invalid_scheme(self) -> None:
        tool = WebFetchTool()
        result = await tool._execute({"url": "ftp://example.com"})
        assert not result.success
        assert "http:// 或 https://" in result.error

    async def test_missing_hostname(self) -> None:
        tool = WebFetchTool()
        result = await tool._execute({"url": "http://"})
        assert not result.success
        assert "缺少 hostname" in result.error

    async def test_non_standard_port_blocked(self) -> None:
        tool = WebFetchTool()
        result = await tool._execute({"url": "http://example.com:8080/"})
        assert not result.success
        assert "非允许端口" in result.error


class TestDNSResolution:
    @patch("codepilot.tools._impl.web_fetch._resolve_host")
    async def test_dns_failure(self, mock_resolve: MagicMock) -> None:
        mock_resolve.side_effect = SSRFProtectionError("DNS failed")
        tool = WebFetchTool()
        result = await tool._execute({"url": "http://example.com/"})
        assert not result.success
        assert "DNS 解析失败" in result.error

    @patch("codepilot.tools._impl.web_fetch._resolve_host")
    @patch("codepilot.tools._impl.web_fetch._is_private_ip")
    async def test_private_ip_blocked(
        self, mock_private: MagicMock, mock_resolve: MagicMock
    ) -> None:
        mock_resolve.return_value = ["10.0.0.1"]
        mock_private.return_value = True
        tool = WebFetchTool()
        result = await tool._execute({"url": "http://example.com/"})
        assert not result.success
        assert "内网" in result.error or "不允许" in result.error


class TestHTTPRequests:
    @patch("codepilot.tools._impl.web_fetch._resolve_host")
    @patch("codepilot.tools._impl.web_fetch._is_private_ip")
    @patch("codepilot.tools._impl.web_fetch.httpx.AsyncClient")
    async def test_successful_html_fetch(
        self,
        mock_client_cls: MagicMock,
        mock_private: MagicMock,
        mock_resolve: MagicMock,
    ) -> None:
        mock_resolve.return_value = [_EXAMPLE_DOT_COM_IP]
        mock_private.return_value = False

        response = _make_mock_response(
            text="<html><body><h1>Hello</h1></body></html>",
        )
        mock_client_cls.return_value = _make_mock_client(response)

        tool = WebFetchTool()
        result = await tool._execute({"url": "http://example.com/"})
        assert result.success
        assert "Hello" in result.data

    @patch("codepilot.tools._impl.web_fetch._resolve_host")
    @patch("codepilot.tools._impl.web_fetch._is_private_ip")
    @patch("codepilot.tools._impl.web_fetch.httpx.AsyncClient")
    async def test_plain_text_content(
        self,
        mock_client_cls: MagicMock,
        mock_private: MagicMock,
        mock_resolve: MagicMock,
    ) -> None:
        mock_resolve.return_value = [_EXAMPLE_DOT_COM_IP]
        mock_private.return_value = False

        response = _make_mock_response(
            text="plain text response",
            content_type="text/plain",
        )
        mock_client_cls.return_value = _make_mock_client(response)

        tool = WebFetchTool()
        result = await tool._execute({"url": "http://example.com/"})
        assert result.success
        assert "plain text response" in result.data

    @patch("codepilot.tools._impl.web_fetch._resolve_host")
    @patch("codepilot.tools._impl.web_fetch._is_private_ip")
    @patch("codepilot.tools._impl.web_fetch.httpx.AsyncClient")
    async def test_non_html_content_type(
        self,
        mock_client_cls: MagicMock,
        mock_private: MagicMock,
        mock_resolve: MagicMock,
    ) -> None:
        mock_resolve.return_value = [_EXAMPLE_DOT_COM_IP]
        mock_private.return_value = False

        response = _make_mock_response(
            text='{"key": "value"}',
            content_type="application/json",
        )
        mock_client_cls.return_value = _make_mock_client(response)

        tool = WebFetchTool()
        result = await tool._execute({"url": "http://example.com/data.json"})
        assert result.success
        assert '{"key": "value"}' in result.data

    @patch("codepilot.tools._impl.web_fetch._resolve_host")
    @patch("codepilot.tools._impl.web_fetch._is_private_ip")
    @patch("codepilot.tools._impl.web_fetch.httpx.AsyncClient")
    async def test_response_truncated(
        self,
        mock_client_cls: MagicMock,
        mock_private: MagicMock,
        mock_resolve: MagicMock,
    ) -> None:
        mock_resolve.return_value = [_EXAMPLE_DOT_COM_IP]
        mock_private.return_value = False

        large_text = "x" * (60 * 1024)
        response = _make_mock_response(
            text=f"<html>{large_text}</html>",
        )
        mock_client_cls.return_value = _make_mock_client(response)

        tool = WebFetchTool()
        result = await tool._execute({"url": "http://example.com/"})
        assert result.success
        assert "内容已截断" in result.data


class TestHTTPErrors:
    @patch("codepilot.tools._impl.web_fetch._resolve_host")
    @patch("codepilot.tools._impl.web_fetch._is_private_ip")
    @patch("codepilot.tools._impl.web_fetch.httpx.AsyncClient")
    async def test_timeout(
        self,
        mock_client_cls: MagicMock,
        mock_private: MagicMock,
        mock_resolve: MagicMock,
    ) -> None:
        mock_resolve.return_value = [_EXAMPLE_DOT_COM_IP]
        mock_private.return_value = False

        mock_client = AsyncMock()
        mock_client.__aenter__.return_value = mock_client
        mock_client.get.side_effect = httpx.TimeoutException("timed out")
        mock_client_cls.return_value = mock_client

        tool = WebFetchTool()
        result = await tool._execute({"url": "http://example.com/"})
        assert not result.success
        assert "超时" in result.error

    @patch("codepilot.tools._impl.web_fetch._resolve_host")
    @patch("codepilot.tools._impl.web_fetch._is_private_ip")
    @patch("codepilot.tools._impl.web_fetch.httpx.AsyncClient")
    async def test_http_404(
        self,
        mock_client_cls: MagicMock,
        mock_private: MagicMock,
        mock_resolve: MagicMock,
    ) -> None:
        mock_resolve.return_value = [_EXAMPLE_DOT_COM_IP]
        mock_private.return_value = False

        mock_response = MagicMock()
        mock_response.status_code = 404
        mock_response.reason_phrase = "Not Found"

        mock_client = AsyncMock()
        mock_client.__aenter__.return_value = mock_client
        mock_client.get.side_effect = httpx.HTTPStatusError(
            "404", request=MagicMock(), response=mock_response
        )
        mock_client_cls.return_value = mock_client

        tool = WebFetchTool()
        result = await tool._execute({"url": "http://example.com/notfound"})
        assert not result.success
        assert "404" in result.error

    @patch("codepilot.tools._impl.web_fetch._resolve_host")
    @patch("codepilot.tools._impl.web_fetch._is_private_ip")
    @patch("codepilot.tools._impl.web_fetch.httpx.AsyncClient")
    async def test_invalid_url_error(
        self,
        mock_client_cls: MagicMock,
        mock_private: MagicMock,
        mock_resolve: MagicMock,
    ) -> None:
        mock_resolve.return_value = [_EXAMPLE_DOT_COM_IP]
        mock_private.return_value = False

        mock_client = AsyncMock()
        mock_client.__aenter__.return_value = mock_client
        mock_client.get.side_effect = httpx.InvalidURL("bad url")
        mock_client_cls.return_value = mock_client

        tool = WebFetchTool()
        result = await tool._execute({"url": "http://example.com/"})
        assert not result.success
        assert "无效的 URL" in result.error

    @patch("codepilot.tools._impl.web_fetch._resolve_host")
    @patch("codepilot.tools._impl.web_fetch._is_private_ip")
    @patch("codepilot.tools._impl.web_fetch.httpx.AsyncClient")
    async def test_connection_error(
        self,
        mock_client_cls: MagicMock,
        mock_private: MagicMock,
        mock_resolve: MagicMock,
    ) -> None:
        mock_resolve.return_value = [_EXAMPLE_DOT_COM_IP]
        mock_private.return_value = False

        mock_client = AsyncMock()
        mock_client.__aenter__.return_value = mock_client
        mock_client.get.side_effect = httpx.RequestError("connection failed")
        mock_client_cls.return_value = mock_client

        tool = WebFetchTool()
        result = await tool._execute({"url": "http://example.com/"})
        assert not result.success
        assert "请求失败" in result.error

    @patch("codepilot.tools._impl.web_fetch._resolve_host")
    @patch("codepilot.tools._impl.web_fetch._is_private_ip")
    @patch("codepilot.tools._impl.web_fetch.httpx.AsyncClient")
    async def test_unexpected_exception(
        self,
        mock_client_cls: MagicMock,
        mock_private: MagicMock,
        mock_resolve: MagicMock,
    ) -> None:
        mock_resolve.return_value = [_EXAMPLE_DOT_COM_IP]
        mock_private.return_value = False

        mock_client = AsyncMock()
        mock_client.__aenter__.return_value = mock_client
        mock_client.get.side_effect = RuntimeError("unexpected")
        mock_client_cls.return_value = mock_client

        tool = WebFetchTool()
        result = await tool._execute({"url": "http://example.com/"})
        assert not result.success
        assert "抓取失败" in result.error
