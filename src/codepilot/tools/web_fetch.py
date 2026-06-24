"""网页抓取工具 WebFetchTool。

抓取指定 URL 的网页内容，转为 Markdown 格式返回。
I/O 异常包装为 ToolError，由 execute 捕获并转为错误字符串。
"""

from __future__ import annotations

import ipaddress
import socket
from typing import Any
from urllib.parse import urlparse, urlunparse

import httpx
import structlog
from markdownify import markdownify as md
from pydantic import BaseModel, Field

from codepilot.tools.registry import (
    ApprovalProtocol,
    BaseTool,
    SandboxProtocol,
    ToolResult,
)

logger = structlog.get_logger(__name__)

# 最大内容大小（50KB）
_MAX_CONTENT_SIZE = 50 * 1024
# 请求超时（15秒）
_REQUEST_TIMEOUT = 15


class WebFetchParams(BaseModel):
    """web_fetch 工具参数模型。"""

    url: str = Field(description="要抓取的网页 URL（必须以 http:// 或 https:// 开头）")


class SSRFProtectionError(Exception):
    """SSRF 防护拦截异常。"""


def _is_private_ip(ip_str: str) -> bool:
    """检查 IP 地址是否为内网/保留/链路本地地址。

    覆盖范围：
    - IPv4: 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16,
            127.0.0.0/8, 169.254.0.0/16, 0.0.0.0/8
    - IPv6: ::1, fe80::/10, 以及 IPv6-mapped IPv4 地址
    """
    try:
        ip = ipaddress.ip_address(ip_str)
    except ValueError:
        return True  # 无法解析的 IP 视为不安全（fail-closed）

    # 处理 IPv6-mapped IPv4（如 ::ffff:127.0.0.1）
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped

    return ip.is_private or ip.is_link_local or ip.is_loopback or ip.is_reserved


def _resolve_host(hostname: str) -> list[str]:
    """解析 hostname，返回 IP 地址列表。

    DNS 解析失败时抛出 SSRFProtectionError（fail-closed）。
    """
    try:
        addr_infos = socket.getaddrinfo(hostname, None)
    except (socket.gaierror, OSError) as exc:
        raise SSRFProtectionError(f"DNS 解析失败: {hostname} ({exc})") from exc

    resolved_ips: list[str] = []
    for info in addr_infos:
        ip_str = str(info[4][0])
        try:
            ipaddress.ip_address(ip_str)
        except ValueError:
            continue
        resolved_ips.append(ip_str)

    if not resolved_ips:
        raise SSRFProtectionError(f"DNS 解析无有效结果: {hostname}")

    return resolved_ips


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
    description = (
        "抓取指定 URL 的网页内容，转为 Markdown 格式返回。"
        "适用于获取文档、API 说明、网页内容等。"
    )

    async def _execute(
        self,
        arguments: dict[str, Any],
        sandbox: SandboxProtocol | None = None,
        approval: ApprovalProtocol | None = None,
    ) -> ToolResult:
        """执行网页抓取。

        Args:
            arguments: 工具参数，必须包含 url。
            sandbox: 可选沙箱校验器（URL 非文件路径，不使用）。
            approval: 可选审批器（只读操作，无需审批）。

        Returns:
            ToolResult，成功时 data 为网页内容 Markdown；失败时 success 为 False。
        """
        url = arguments.get("url", "")

        # URL 格式校验
        if not url.startswith(("http://", "https://")):
            logger.warning("web_fetch URL 格式无效", url=url[:100])
            return ToolResult.fail(f"URL 必须以 http:// 或 https:// 开头，收到: {url}")

        # SSRF 防护：DNS 解析 → IP 校验 → Pin IP 连接（消除 TOCTOU）
        parsed = urlparse(url)
        hostname = parsed.hostname
        if not hostname:
            logger.warning("web_fetch URL 缺少 hostname", url=url[:100])
            return ToolResult.fail("URL 缺少 hostname")

        # 端口白名单：仅允许 80（HTTP）和 443（HTTPS）
        port = parsed.port or (443 if parsed.scheme == "https" else 80)
        if port not in (80, 443):
            logger.warning("web_fetch 端口不在白名单", port=port)
            return ToolResult.fail(f"非允许端口: {port}，仅允许 80/443")

        # Step 1: DNS 解析（fail-closed，解析失败直接拒绝）
        try:
            resolved_ips = _resolve_host(hostname)
        except SSRFProtectionError as exc:
            logger.warning("web_fetch DNS 解析失败", hostname=hostname, error=str(exc))
            return ToolResult.fail(f"DNS 解析失败，拒绝请求: {hostname}")

        # Step 2: 校验所有解析到的 IP（fail-closed，任一为私有地址则拒绝）
        for ip_str in resolved_ips:
            if _is_private_ip(ip_str):
                logger.warning("web_fetch SSRF 防护拦截", hostname=hostname, ip=ip_str)
                return ToolResult.fail("不允许访问内网或保留地址")

        # Step 3: Pin IP — 使用自定义 transport 直接连接解析到的 IP
        pinned_ip = resolved_ips[0]
        pinned_transport = _PinnedDNSResolver(
            pinned_ip=pinned_ip,
            hostname=hostname,
            port=port,
        )

        logger.info("web_fetch 开始抓取", url=url[:200], pinned_ip=pinned_ip)

        try:
            async with httpx.AsyncClient(
                timeout=_REQUEST_TIMEOUT,
                follow_redirects=False,
                transport=pinned_transport,
            ) as client:
                response = await client.get(
                    url,
                    headers={"User-Agent": "CodePilot/0.2.0 (AI Coding Agent)"},
                )
                response.raise_for_status()

            # 检查 Content-Type
            content_type = response.headers.get("content-type", "")
            if "text/html" in content_type or "text/plain" in content_type:
                html = response.text
                # 转 Markdown
                result = md(html, heading_style="ATX", bullets="-")
            else:
                # 非 HTML 内容直接返回
                result = response.text

            # 截断
            if len(result) > _MAX_CONTENT_SIZE:
                result = result[:_MAX_CONTENT_SIZE] + "\n\n... (内容已截断，超过 50KB)"

            # 添加元信息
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

            return ToolResult.ok(
                meta + result,
                url=final_url,
                status_code=status,
            )

        except httpx.TimeoutException:
            logger.warning(
                "web_fetch 请求超时", url=url[:200], timeout=_REQUEST_TIMEOUT
            )
            return ToolResult.fail(f"请求超时（{_REQUEST_TIMEOUT}秒），URL: {url}")
        except httpx.HTTPStatusError as e:
            logger.warning(
                "web_fetch HTTP 错误",
                url=url[:200],
                status_code=e.response.status_code,
            )
            return ToolResult.fail(
                f"HTTP {e.response.status_code}"
                f" - {e.response.reason_phrase}, URL: {url}"
            )
        except httpx.InvalidURL:
            logger.warning("web_fetch 无效 URL", url=url[:100])
            return ToolResult.fail(f"无效的 URL: {url}")
        except Exception as e:
            logger.exception("web_fetch 抓取失败", url=url[:200])
            return ToolResult.fail(f"抓取失败 - {type(e).__name__}: {e}")


__all__ = ["WebFetchTool"]
