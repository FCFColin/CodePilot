"""web_fetch 工具测试。

覆盖正常抓取、URL 校验、超时、HTTP 错误等路径。
使用 unittest.mock 模拟 httpx 请求，不依赖真实网络。
"""

from __future__ import annotations

import socket
from unittest.mock import AsyncMock, patch

import httpx
import pytest

from codepilot.tools.web_fetch import WebFetchTool


def _mock_resolve_host_safe(hostname: str) -> list[str]:
    """测试用：始终返回 ['1.2.3.4']，跳过真实 DNS 解析。"""
    return ["1.2.3.4"]


def _mock_is_private_ip_safe(ip_str: str) -> bool:
    """测试用：始终返回 False，跳过 SSRF 检查。"""
    return False


@pytest.fixture
def tool() -> WebFetchTool:
    return WebFetchTool()


class TestWebFetchTool:
    """WebFetchTool 测试：正常/边界/错误路径。"""

    def test_name_and_description(self, tool: WebFetchTool) -> None:
        assert tool.name == "web_fetch"
        assert "URL" in tool.description

    async def test_missing_url(self, tool: WebFetchTool) -> None:
        result = await tool.execute({})
        assert result.success is False

    async def test_invalid_url_scheme(self, tool: WebFetchTool) -> None:
        result = await tool.execute({"url": "ftp://example.com"})
        assert result.success is False
        assert "http://" in result.error

    async def test_successful_fetch(self, tool: WebFetchTool) -> None:
        mock_response = AsyncMock()
        mock_response.text = "<html><body><h1>Hello</h1><p>World</p></body></html>"
        mock_response.status_code = 200
        mock_response.headers = {"content-type": "text/html"}
        mock_response.url = "https://example.com"
        mock_response.raise_for_status = lambda: None

        with (
            patch(
                "codepilot.tools.web_fetch.httpx.AsyncClient",
            ) as mock_client,
            patch(
                "codepilot.tools.web_fetch._resolve_host",
                _mock_resolve_host_safe,
            ),
            patch(
                "codepilot.tools.web_fetch._is_private_ip",
                _mock_is_private_ip_safe,
            ),
        ):
            instance = mock_client.return_value
            instance.__aenter__ = AsyncMock(return_value=instance)
            instance.__aexit__ = AsyncMock(return_value=False)
            instance.get = AsyncMock(return_value=mock_response)

            result = await tool.execute({"url": "https://example.com"})
            assert "Hello" in result.data
            assert "200" in result.data

    async def test_timeout(self, tool: WebFetchTool) -> None:
        with (
            patch(
                "codepilot.tools.web_fetch.httpx.AsyncClient",
            ) as mock_client,
            patch(
                "codepilot.tools.web_fetch._resolve_host",
                _mock_resolve_host_safe,
            ),
            patch(
                "codepilot.tools.web_fetch._is_private_ip",
                _mock_is_private_ip_safe,
            ),
        ):
            instance = mock_client.return_value
            instance.__aenter__ = AsyncMock(return_value=instance)
            instance.__aexit__ = AsyncMock(return_value=False)
            instance.get = AsyncMock(
                side_effect=httpx.TimeoutException("timeout"),
            )

            result = await tool.execute({"url": "https://example.com"})
            assert result.success is False
            assert "超时" in result.error

    async def test_http_error(self, tool: WebFetchTool) -> None:
        mock_response = AsyncMock()
        mock_response.status_code = 404
        mock_response.reason_phrase = "Not Found"
        error = httpx.HTTPStatusError(
            "404",
            request=AsyncMock(),
            response=mock_response,
        )

        with (
            patch(
                "codepilot.tools.web_fetch.httpx.AsyncClient",
            ) as mock_client,
            patch(
                "codepilot.tools.web_fetch._resolve_host",
                _mock_resolve_host_safe,
            ),
            patch(
                "codepilot.tools.web_fetch._is_private_ip",
                _mock_is_private_ip_safe,
            ),
        ):
            instance = mock_client.return_value
            instance.__aenter__ = AsyncMock(return_value=instance)
            instance.__aexit__ = AsyncMock(return_value=False)
            instance.get = AsyncMock(side_effect=error)

            result = await tool.execute(
                {"url": "https://example.com/notfound"},
            )
            assert result.success is False
            assert "404" in result.error

    async def test_content_type_non_html(
        self,
        tool: WebFetchTool,
    ) -> None:
        """非 HTML Content-Type 直接返回原文。"""
        mock_response = AsyncMock()
        mock_response.text = '{"key": "value"}'
        mock_response.status_code = 200
        mock_response.headers = {
            "content-type": "application/json",
        }
        mock_response.url = "https://api.example.com/data"
        mock_response.raise_for_status = lambda: None

        with (
            patch(
                "codepilot.tools.web_fetch.httpx.AsyncClient",
            ) as mock_client,
            patch(
                "codepilot.tools.web_fetch._resolve_host",
                _mock_resolve_host_safe,
            ),
            patch(
                "codepilot.tools.web_fetch._is_private_ip",
                _mock_is_private_ip_safe,
            ),
        ):
            instance = mock_client.return_value
            instance.__aenter__ = AsyncMock(return_value=instance)
            instance.__aexit__ = AsyncMock(return_value=False)
            instance.get = AsyncMock(return_value=mock_response)

            result = await tool.execute(
                {"url": "https://api.example.com/data"},
            )
            assert '{"key": "value"}' in result.data

    async def test_truncation(self, tool: WebFetchTool) -> None:
        """超过 50KB 的内容被截断。"""
        long_content = "<html><body>" + "x" * (60 * 1024) + "</body></html>"
        mock_response = AsyncMock()
        mock_response.text = long_content
        mock_response.status_code = 200
        mock_response.headers = {"content-type": "text/html"}
        mock_response.url = "https://example.com/long"
        mock_response.raise_for_status = lambda: None

        with (
            patch(
                "codepilot.tools.web_fetch.httpx.AsyncClient",
            ) as mock_client,
            patch(
                "codepilot.tools.web_fetch._resolve_host",
                _mock_resolve_host_safe,
            ),
            patch(
                "codepilot.tools.web_fetch._is_private_ip",
                _mock_is_private_ip_safe,
            ),
        ):
            instance = mock_client.return_value
            instance.__aenter__ = AsyncMock(return_value=instance)
            instance.__aexit__ = AsyncMock(return_value=False)
            instance.get = AsyncMock(return_value=mock_response)

            result = await tool.execute(
                {"url": "https://example.com/long"},
            )
            assert "截断" in result.data


class TestSSRFProtection:
    """SSRF 防护测试：DNS 解析、内网 IP 拦截、端口白名单。"""

    def test_dns_resolve_fail_closed(self) -> None:
        """DNS 解析失败时抛出 SSRFProtectionError。"""
        from codepilot.tools.web_fetch import (
            SSRFProtectionError,
            _resolve_host,
        )

        with (
            patch(
                "codepilot.tools.web_fetch.socket.getaddrinfo",
                side_effect=socket.gaierror,
            ),
            pytest.raises(SSRFProtectionError),
        ):
            _resolve_host("unresolvable.invalid")

    def test_ipv6_mapped_ipv4_detected(self) -> None:
        """IPv6-mapped IPv4 地址被识别为内网地址。"""
        from codepilot.tools.web_fetch import _is_private_ip

        assert _is_private_ip("::ffff:127.0.0.1") is True

    @pytest.mark.parametrize(
        "ip_addr",
        ["127.0.0.1", "10.0.0.1", "192.168.1.1", "172.16.0.1"],
    )
    def test_private_ip_blocked(self, ip_addr: str) -> None:
        """内网 IP 地址被拦截。"""
        from codepilot.tools.web_fetch import _is_private_ip

        assert _is_private_ip(ip_addr) is True

    def test_public_ip_allowed(self) -> None:
        """公网 IP 不被拦截。"""
        from codepilot.tools.web_fetch import _is_private_ip

        assert _is_private_ip("8.8.8.8") is False

    def test_resolve_host_returns_ips(self) -> None:
        """_resolve_host 正常返回 IP 列表。"""
        from codepilot.tools.web_fetch import _resolve_host

        fake_addr_info = [
            (
                socket.AF_INET,
                socket.SOCK_STREAM,
                6,
                "",
                ("8.8.8.8", 0),
            ),
        ]
        with patch(
            "codepilot.tools.web_fetch.socket.getaddrinfo",
            return_value=fake_addr_info,
        ):
            resolved_ips = _resolve_host("dns.google")
        assert resolved_ips == ["8.8.8.8"]

    async def test_port_whitelist(self, tool: WebFetchTool) -> None:
        """访问非 80/443 端口时被拦截。"""
        result = await tool.execute(
            {"url": "http://example.com:8080/"},
        )
        assert result.success is False
        assert "端口" in result.error

    async def test_dns_pinning(self, tool: WebFetchTool) -> None:
        """DNS pinning：_PinnedDNSResolver 使用解析到的 IP。"""
        with (
            patch(
                "codepilot.tools.web_fetch._resolve_host",
                _mock_resolve_host_safe,
            ),
            patch(
                "codepilot.tools.web_fetch._is_private_ip",
                _mock_is_private_ip_safe,
            ),
            patch(
                "codepilot.tools.web_fetch._PinnedDNSResolver",
            ) as mock_resolver,
            patch(
                "codepilot.tools.web_fetch.httpx.AsyncClient",
            ) as mock_client,
        ):
            mock_resp = AsyncMock()
            mock_resp.text = "ok"
            mock_resp.status_code = 200
            mock_resp.headers = {
                "content-type": "text/plain",
            }
            mock_resp.url = "https://1.2.3.4/"
            mock_resp.raise_for_status = lambda: None

            instance = mock_client.return_value
            instance.__aenter__ = AsyncMock(return_value=instance)
            instance.__aexit__ = AsyncMock(return_value=False)
            instance.get = AsyncMock(return_value=mock_resp)

            await tool.execute({"url": "https://example.com/"})

        # 验证 _PinnedDNSResolver 使用了正确的 pinned IP
        mock_resolver.assert_called_once()
        kwargs = mock_resolver.call_args.kwargs
        assert kwargs["pinned_ip"] == "1.2.3.4"
        assert kwargs["hostname"] == "example.com"
