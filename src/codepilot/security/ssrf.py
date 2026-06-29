"""SSRF（Server-Side Request Forgery）防护工具函数。

提供 IP 私有地址检查、DNS 解析与校验功能，
供 web_fetch、MCP HTTP 传输等需要发起外部连接的模块复用。
"""

from __future__ import annotations

import ipaddress
import socket
from urllib.parse import urlparse


class SSRFProtectionError(Exception):
    """SSRF 防护拦截异常。"""


def is_private_ip(ip_str: str) -> bool:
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


def resolve_host(hostname: str) -> list[str]:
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


def validate_url_against_ssrf(
    url: str, *, allowed_ports: set[int] | None = None
) -> None:
    """校验 URL 是否安全（SSRF 防护）。

    检查项：
    1. URL scheme 必须为 http 或 https
    2. 端口必须在 allowed_ports 内（默认 80/443）
    3. DNS 解析 hostname
    4. 所有解析到的 IP 不得为私有/保留/链路本地地址

    Args:
        url: 待校验的 URL。
        allowed_ports: 允许的端口集合，None 时默认 {80, 443}。

    Raises:
        SSRFProtectionError: URL 不安全时抛出。
    """
    if allowed_ports is None:
        allowed_ports = {80, 443}

    parsed = urlparse(url)

    # 1. Scheme 校验
    if parsed.scheme not in ("http", "https"):
        raise SSRFProtectionError(
            f"不允许的 scheme: {parsed.scheme}（仅允许 http/https）"
        )

    hostname = parsed.hostname
    if not hostname:
        raise SSRFProtectionError("URL 缺少 hostname")

    # 2. 端口校验
    port = parsed.port or (443 if parsed.scheme == "https" else 80)
    if port not in allowed_ports:
        raise SSRFProtectionError(f"端口 {port} 不在允许列表 {allowed_ports}")

    # 3. DNS 解析
    resolved_ips = resolve_host(hostname)

    # 4. IP 校验（fail-closed：任一为私有地址则拒绝）
    for ip_str in resolved_ips:
        if is_private_ip(ip_str):
            raise SSRFProtectionError(
                f"hostname {hostname} 解析到私有/保留地址 {ip_str}，已拦截（SSRF 防护）"
            )


__all__ = [
    "SSRFProtectionError",
    "is_private_ip",
    "resolve_host",
    "validate_url_against_ssrf",
]
