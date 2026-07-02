from __future__ import annotations

import socket
from unittest.mock import patch

import pytest

from codepilot.security.ssrf import SSRFProtectionError, is_private_ip, resolve_host


class TestIsPrivateIP:
    def test_loopback(self) -> None:
        assert is_private_ip("127.0.0.1") is True
        assert is_private_ip("127.255.255.255") is True

    def test_private_10(self) -> None:
        assert is_private_ip("10.0.0.1") is True
        assert is_private_ip("10.255.255.255") is True

    def test_private_172_16(self) -> None:
        assert is_private_ip("172.16.0.1") is True
        assert is_private_ip("172.31.255.255") is True

    def test_private_192_168(self) -> None:
        assert is_private_ip("192.168.0.1") is True
        assert is_private_ip("192.168.255.255") is True

    def test_link_local(self) -> None:
        assert is_private_ip("169.254.1.1") is True

    def test_public_ip(self) -> None:
        assert is_private_ip("8.8.8.8") is False
        assert is_private_ip("93.184.216.34") is False
        assert is_private_ip("1.1.1.1") is False

    def test_ipv6_loopback(self) -> None:
        assert is_private_ip("::1") is True

    def test_ipv6_private(self) -> None:
        assert is_private_ip("fc00::") is True

    def test_invalid_ip_returns_true_fail_closed(self) -> None:
        assert is_private_ip("not.an.ip") is True
        assert is_private_ip("") is True

    def test_ipv4_mapped_ipv6_loopback(self) -> None:
        assert is_private_ip("::ffff:127.0.0.1") is True

    def test_ipv4_mapped_ipv6_public(self) -> None:
        assert is_private_ip("::ffff:8.8.8.8") is False


class TestResolveHost:
    def test_public_hostname_resolves(self) -> None:
        with patch("codepilot.security.ssrf.socket.getaddrinfo") as mock_gai:
            mock_gai.return_value = [
                (socket.AddressFamily.AF_INET, 0, 0, "", ("93.184.216.34", 0)),
            ]
            ips = resolve_host("example.com")
            assert ips == ["93.184.216.34"]

    def test_localhost_resolves(self) -> None:
        with patch("codepilot.security.ssrf.socket.getaddrinfo") as mock_gai:
            mock_gai.return_value = [
                (socket.AddressFamily.AF_INET, 0, 0, "", ("127.0.0.1", 0)),
            ]
            ips = resolve_host("localhost")
            assert ips == ["127.0.0.1"]

    def test_unresolvable_hostname_raises_error(self) -> None:
        with patch("codepilot.security.ssrf.socket.getaddrinfo") as mock_gai:
            mock_gai.side_effect = socket.gaierror(
                "[Errno -2] Name or service not known"
            )
            with pytest.raises(SSRFProtectionError):
                resolve_host("unknown.example.com")

    def test_invalid_hostname_raises_error(self) -> None:
        with patch("codepilot.security.ssrf.socket.getaddrinfo") as mock_gai:
            mock_gai.side_effect = socket.gaierror("hostname resolution failed")
            with pytest.raises(SSRFProtectionError):
                resolve_host("")

    def test_multiple_ips_returned(self) -> None:
        with patch("codepilot.security.ssrf.socket.getaddrinfo") as mock_gai:
            mock_gai.return_value = [
                (socket.AddressFamily.AF_INET, 0, 0, "", ("93.184.216.34", 0)),
                (socket.AddressFamily.AF_INET, 0, 0, "", ("93.184.216.35", 0)),
            ]
            ips = resolve_host("example.com")
            assert len(ips) == 2
            assert "93.184.216.34" in ips
            assert "93.184.216.35" in ips


class TestValidateURL:
    def test_valid_public_url_passes(self) -> None:
        with patch("codepilot.security.ssrf.socket.getaddrinfo") as mock_gai:
            mock_gai.return_value = [
                (socket.AddressFamily.AF_INET, 0, 0, "", ("93.184.216.34", 0)),
            ]
            from codepilot.security.ssrf import validate_url_against_ssrf
            validate_url_against_ssrf("http://example.com/")
            mock_gai.assert_called_once()

    def test_invalid_scheme_raises(self) -> None:
        from codepilot.security.ssrf import validate_url_against_ssrf
        with pytest.raises(SSRFProtectionError, match="scheme"):
            validate_url_against_ssrf("ftp://example.com/")
