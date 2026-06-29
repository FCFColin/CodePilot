from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest

from codepilot.tools.web_fetch import WebFetchTool, _PinnedDNSResolver


def _safe_resolve(hostname: str) -> list[str]:
    return ["1.2.3.4"]


def _safe_private(ip: str) -> bool:
    return False


@pytest.fixture
def tool() -> WebFetchTool:
    return WebFetchTool()


class TestPinnedDNSResolver:
    async def test_ipv4(self) -> None:
        r = _PinnedDNSResolver("1.2.3.4", "example.com", 443)
        req = MagicMock()
        req.method = "GET"
        req.url = httpx.URL("https://example.com/path?q=1")
        req.headers = {}
        req.content = b""
        mt = AsyncMock()
        resp = AsyncMock()
        mt.handle_async_request = AsyncMock(return_value=resp)
        r._transport = mt
        result = await r.handle_async_request(req)
        assert result is resp
        called = mt.handle_async_request.call_args[0][0]
        assert "1.2.3.4" in str(called.url)

    async def test_ipv6(self) -> None:
        r = _PinnedDNSResolver("::1", "example.com", 443)
        req = MagicMock()
        req.method = "GET"
        req.url = httpx.URL("https://example.com/path")
        req.headers = {}
        req.content = b""
        mt = AsyncMock()
        resp = AsyncMock()
        mt.handle_async_request = AsyncMock(return_value=resp)
        r._transport = mt
        await r.handle_async_request(req)
        called = mt.handle_async_request.call_args[0][0]
        assert "[::1]" in str(called.url)

    async def test_aclose(self) -> None:
        r = _PinnedDNSResolver("1.2.3.4", "x.com", 443)
        r._transport = AsyncMock()
        r._transport.aclose = AsyncMock()
        await r.aclose()
        r._transport.aclose.assert_called_once()


class TestSSRFAndErrors:
    async def test_missing_hostname(self, tool: WebFetchTool) -> None:
        result = await tool.execute({"url": "https:///path"})
        assert result.success is False
        assert "hostname" in result.error

    async def test_dns_resolve_fail(self, tool: WebFetchTool) -> None:
        from codepilot.security.ssrf import SSRFProtectionError

        with patch(
            "codepilot.tools.web_fetch._resolve_host",
            side_effect=SSRFProtectionError("dns fail"),
        ):
            result = await tool.execute({"url": "https://unresolvable.invalid/"})
            assert result.success is False

    async def test_private_ip_blocked(self, tool: WebFetchTool) -> None:
        with (
            patch(
                "codepilot.tools.web_fetch._resolve_host", return_value=["127.0.0.1"]
            ),
            patch("codepilot.tools.web_fetch._is_private_ip", return_value=True),
        ):
            result = await tool.execute({"url": "https://internal.example.com/"})
            assert result.success is False

    async def test_invalid_url_exception(self, tool: WebFetchTool) -> None:
        with (
            patch("codepilot.tools.web_fetch._resolve_host", _safe_resolve),
            patch("codepilot.tools.web_fetch._is_private_ip", _safe_private),
            patch("codepilot.tools.web_fetch.httpx.AsyncClient") as mc,
        ):
            inst = mc.return_value
            inst.__aenter__ = AsyncMock(return_value=inst)
            inst.__aexit__ = AsyncMock(return_value=False)
            inst.get = AsyncMock(side_effect=httpx.InvalidURL("bad"))
            result = await tool.execute({"url": "https://example.com/"})
            assert result.success is False

    async def test_generic_exception(self, tool: WebFetchTool) -> None:
        with (
            patch("codepilot.tools.web_fetch._resolve_host", _safe_resolve),
            patch("codepilot.tools.web_fetch._is_private_ip", _safe_private),
            patch("codepilot.tools.web_fetch.httpx.AsyncClient") as mc,
        ):
            inst = mc.return_value
            inst.__aenter__ = AsyncMock(return_value=inst)
            inst.__aexit__ = AsyncMock(return_value=False)
            inst.get = AsyncMock(side_effect=RuntimeError("unexpected"))
            result = await tool.execute({"url": "https://example.com/"})
            assert result.success is False

    async def test_multiple_ips_one_private(self, tool: WebFetchTool) -> None:
        with (
            patch(
                "codepilot.tools.web_fetch._resolve_host",
                return_value=["1.2.3.4", "10.0.0.1"],
            ),
            patch(
                "codepilot.tools.web_fetch._is_private_ip", side_effect=[False, True]
            ),
        ):
            result = await tool.execute({"url": "https://example.com/"})
            assert result.success is False
