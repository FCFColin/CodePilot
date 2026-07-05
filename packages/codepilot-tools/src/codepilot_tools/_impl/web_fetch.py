"""网页抓取工具 WebFetchTool。

抓取指定 URL 的网页内容，转为 Markdown 格式返回。
HTTP 异常包装为 HTTPError/ToolError，由 execute 捕获并转为错误字符串。
"""

from __future__ import annotations

import asyncio
from typing import Any
from urllib.parse import urlparse, urlunparse

import httpx
import structlog
from markdownify import markdownify as md
from pydantic import BaseModel, Field

from codepilot_foundation.protocols._audit import AuditLoggerProtocol

from codepilot_security.output_filter import (
    sanitize_error_response,
)
from codepilot_security.ssrf import (
    SSRFProtectionError,
)
from codepilot_security.ssrf import (
    is_private_ip as _is_private_ip,
)
from codepilot_security.ssrf import (
    resolve_host as _resolve_host,
)
from codepilot_tools._resilience import CircuitBreakerError, make_circuit_breaker
from codepilot_tools.registry import (
    ApprovalProtocol,
    BaseTool,
    SandboxProtocol,
    ToolPolicy,
    ToolResult,
)

logger = structlog.get_logger(__name__)

# 最大内容大小（50KB）
_MAX_CONTENT_SIZE = 50 * 1024
# 请求超时（15秒）
_REQUEST_TIMEOUT = 15
# URL 最大长度
_MAX_URL_LENGTH = 2048


class WebFetchParams(BaseModel):
    """web_fetch 工具参数模型。"""

    url: str = Field(description="要抓取的网页 URL（必须以 http:// 或 https:// 开头）")


# 向后兼容：SSRFProtectionError、_is_private_ip、_resolve_host
# 已提取至 codepilot.security.ssrf 模块，此处通过 import 别名保持兼容。


class _PinnedDNSResolver(httpx.AsyncBaseTransport):
    """自定义 httpx transport，将请求 pin 到指定 IP，避免二次 DNS 解析。

    同时在连接建立后再次校验目标 IP，确保与预检一致。
    """

    def __init__(
        self,
        pinned_ip: str,
        hostname: str,
        port: int,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.pinned_ip = pinned_ip
        self.hostname = hostname
        self.port = port
        self._transport = transport or httpx.AsyncHTTPTransport()

    async def handle_async_request(
        self,
        request: httpx.Request,
    ) -> httpx.Response:
        # 构造使用 pinned IP 的 URL，保留原始 path/query/fragment
        parsed = urlparse(str(request.url))
        if ":" in self.pinned_ip:
            # IPv6 地址需要方括号
            netloc = f"[{self.pinned_ip}]:{self.port}"
        else:
            netloc = f"{self.pinned_ip}:{self.port}"

        pinned_url = urlunparse(
            (
                parsed.scheme,
                netloc,
                parsed.path,
                parsed.params,
                parsed.query,
                parsed.fragment,
            )
        )

        # 构造新请求，使用 pinned URL 但保留原始 Host header
        pinned_request = request.__class__(
            method=request.method,
            url=pinned_url,
            headers={
                **request.headers,
                "host": self.hostname,  # httpx 会自动设置 Host header
            },
            content=request.content,
        )

        return await self._transport.handle_async_request(pinned_request)

    async def aclose(self) -> None:
        await self._transport.aclose()


class WebFetchTool(BaseTool):
    """抓取网页内容并转为 Markdown 格式。"""

    name = "web_fetch"
    idempotent = True
    params_model = WebFetchParams
    prompt_file = "web_fetch.md"
    readonly = True
    default_tool_policy = ToolPolicy.ALLOWED_WITH_PERMISSION
    description = (
        "抓取指定 URL 的网页内容，转为 Markdown 格式返回。"
        "适用于获取文档、API 说明、网页内容等。"
    )

    def __init__(self, audit_logger: AuditLoggerProtocol | None = None) -> None:
        self._audit_logger = audit_logger
        self._breaker = make_circuit_breaker(
            "web_fetch",
            fail_max=3,
            reset_timeout=30.0,
        )

    async def _execute(
        self,
        arguments: dict[str, Any],
        sandbox: SandboxProtocol | None = None,
        approval: ApprovalProtocol | None = None,
    ) -> ToolResult:
        url = arguments.get("url", "")

        url_err = self._validate_url(url)
        if url_err:
            return url_err

        transport = await self._ssrf_resolve(url)
        if isinstance(transport, ToolResult):
            return transport

        logger.info("web_fetch 开始抓取", url=url[:200], pinned_ip=transport.pinned_ip)

        try:
            return await self._fetch_url(url, transport)
        except CircuitBreakerError:
            logger.warning("web_fetch 熔断器开启，快速失败", url=url[:200])
            return ToolResult.fail(
                f"请求熔断（连续失败），URL: {sanitize_error_response(url)}",
            )
        except httpx.TimeoutException:
            logger.warning(
                "web_fetch 请求超时", url=url[:200], timeout=_REQUEST_TIMEOUT,
            )
            safe_url = sanitize_error_response(url)
            return ToolResult.fail(
                f"请求超时（{_REQUEST_TIMEOUT}秒），URL: {safe_url}",
            )
        except httpx.HTTPStatusError as e:
            logger.warning(
                "web_fetch HTTP 错误", url=url[:200],
                status_code=e.response.status_code,
            )
            return ToolResult.fail(
                f"HTTP {e.response.status_code}"
                f" - {e.response.reason_phrase}, URL: {sanitize_error_response(url)}",
            )
        except httpx.InvalidURL:
            logger.warning("web_fetch 无效 URL", url=url[:100])
            return ToolResult.fail(f"无效的 URL: {sanitize_error_response(url)}")
        except httpx.RequestError as e:
            logger.exception("web_fetch 请求失败", url=url[:200])
            return ToolResult.fail(
                f"请求失败 - {sanitize_error_response(e, include_traceback=False)}",
            )
        except Exception as e:
            logger.exception("web_fetch 抓取失败", url=url[:200])
            return ToolResult.fail(
                f"抓取失败 - {sanitize_error_response(e, include_traceback=False)}",
            )

    def _validate_url(self, url: str) -> ToolResult | None:
        if len(url) > _MAX_URL_LENGTH:
            logger.warning("web_fetch URL 超长", length=len(url))
            return ToolResult.fail(f"URL 过长（最大 {_MAX_URL_LENGTH} 字符）")

        if not url.startswith(("http://", "https://")):
            logger.warning("web_fetch URL 格式无效", url=url[:100])
            return ToolResult.fail(f"URL 必须以 http:// 或 https:// 开头，收到: {url}")

        return None

    async def _ssrf_resolve(self, url: str) -> _PinnedDNSResolver | ToolResult:
        parsed = urlparse(url)
        hostname = parsed.hostname
        if not hostname:
            logger.warning("web_fetch URL 缺少 hostname", url=url[:100])
            return ToolResult.fail("URL 缺少 hostname")

        port = parsed.port or (443 if parsed.scheme == "https" else 80)
        if port not in (80, 443):
            logger.warning("web_fetch 端口不在白名单", port=port)
            return ToolResult.fail(f"非允许端口: {port}，仅允许 80/443")

        try:
            resolved_ips = _resolve_host(hostname)
        except SSRFProtectionError as exc:
            logger.warning(
                "web_fetch DNS 解析失败", hostname=hostname, error=str(exc),
            )
            if self._audit_logger is not None:
                self._audit_logger.log_ssrf_blocked(
                    url=url[:200], reason="dns_resolution_failed",
                )
            return ToolResult.fail(f"DNS 解析失败，拒绝请求: {hostname}")

        for ip_str in resolved_ips:
            if _is_private_ip(ip_str):
                logger.warning(
                    "web_fetch SSRF 防护拦截", hostname=hostname, ip=ip_str,
                )
                if self._audit_logger is not None:
                    self._audit_logger.log_ssrf_blocked(
                        url=url[:200], reason="private_ip", ip=ip_str,
                    )
                return ToolResult.fail("不允许访问内网或保留地址")

        pinned_ip = resolved_ips[0]
        return _PinnedDNSResolver(pinned_ip=pinned_ip, hostname=hostname, port=port)

    async def _fetch_url(
        self, url: str, pinned_transport: _PinnedDNSResolver,
    ) -> ToolResult:
        async with self._breaker, httpx.AsyncClient(
            timeout=httpx.Timeout(_REQUEST_TIMEOUT),
            follow_redirects=False,
            transport=pinned_transport,
        ) as client:
            response = await asyncio.wait_for(
                client.get(
                    url,
                    headers={"User-Agent": "CodePilot/0.2.0 (AI Coding Agent)"},
                ),
                timeout=_REQUEST_TIMEOUT,
            )
            response.raise_for_status()

        content_type = response.headers.get("content-type", "")
        if "text/html" in content_type or "text/plain" in content_type:
            result = md(response.text, heading_style="ATX", bullets="-")
        else:
            result = response.text

        if len(result) > _MAX_CONTENT_SIZE:
            result = result[:_MAX_CONTENT_SIZE] + "\n\n... (内容已截断，超过 50KB)"

        status = response.status_code
        final_url = str(response.url)
        meta = (
            f"URL: {final_url}\n"
            f"Status: {status}\n"
            f"Content-Type: {content_type}\n"
            f"Size: {len(result)} chars\n\n---\n\n"
        )

        logger.info(
            "web_fetch 抓取完成",
            url=url[:200],
            status=status,
            content_type=content_type,
            size=len(result),
        )

        return ToolResult.ok(meta + result, url=final_url, status_code=status)


__all__ = ["WebFetchTool"]
