from __future__ import annotations

import ipaddress
import socket
from urllib.parse import urlparse


class SSRFProtectionError(Exception):
    """SSRF 防护拦截异常。"""


def is_private_ip(ip_str: str) -> bool:
    try:
        ip = ipaddress.ip_address(ip_str)
    except ValueError:
        return True

    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped

    return ip.is_private or ip.is_link_local or ip.is_loopback or ip.is_reserved or ip.is_multicast


def resolve_host(hostname: str) -> list[str]:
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
    if allowed_ports is None:
        allowed_ports = {80, 443}

    parsed = urlparse(url)

    if parsed.scheme not in ("http", "https"):
        raise SSRFProtectionError(
            f"不允许的 scheme: {parsed.scheme}（仅允许 http/https）"
        )

    hostname = parsed.hostname
    if not hostname:
        raise SSRFProtectionError("URL 缺少 hostname")

    port = parsed.port or (443 if parsed.scheme == "https" else 80)
    if port not in allowed_ports:
        raise SSRFProtectionError(f"端口 {port} 不在允许列表 {allowed_ports}")

    resolved_ips = resolve_host(hostname)

    for ip_str in resolved_ips:
        if is_private_ip(ip_str):
            raise SSRFProtectionError(
                f"hostname {hostname} 解析到私有/保留地址 {ip_str}，已拦截（SSRF 防护）"
            )


def validate_redirect_url(redirect_url: str) -> bool:
    parsed = urlparse(redirect_url)

    if parsed.scheme not in ("http", "https"):
        raise SSRFProtectionError(
            f"不允许的 scheme: {parsed.scheme}（仅允许 http/https）"
        )

    hostname = parsed.hostname
    if not hostname:
        raise SSRFProtectionError("重定向 URL 缺少 hostname")

    resolved_ips = resolve_host(hostname)

    for ip_str in resolved_ips:
        if is_private_ip(ip_str):
            raise SSRFProtectionError(
                f"重定向目标 {redirect_url} 解析到私有/保留地址 {ip_str}，已拦截（SSRF 防护）"
            )

    return True


def validate_peer_ip(peer_ip: str) -> bool:
    if is_private_ip(peer_ip):
        raise SSRFProtectionError(
            f"对端 IP {peer_ip} 为私有/保留地址，已拦截（SSRF 防护）"
        )
    return True


__all__ = [
    "SSRFProtectionError",
    "is_private_ip",
    "resolve_host",
    "validate_url_against_ssrf",
    "validate_redirect_url",
    "validate_peer_ip",
]
