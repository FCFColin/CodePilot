"""SSRF defense module tests."""

from __future__ import annotations

import socket
from unittest.mock import patch

import pytest

from codepilot.security.ssrf import (
    SSRFProtectionError,
    is_private_ip,
    resolve_host,
    validate_url_against_ssrf,
)


def _ai(family, ip):
    return (family, socket.SOCK_STREAM, 0, "", (ip, 0))


class TestIsPrivateIp:
    def test_public_v4(self):
        for ip in ["8.8.8.8", "1.1.1.1", "90.10.20.30"]:
            assert is_private_ip(ip) is False

    def test_private_10(self):
        assert is_private_ip("10.0.0.5") is True

    def test_private_172(self):
        assert is_private_ip("172.16.0.0") is True

    def test_private_192(self):
        assert is_private_ip("192.168.0.1") is True

    def test_loopback_v4(self):
        assert is_private_ip("127.0.0.1") is True

    def test_link_local(self):
        assert is_private_ip("169.254.169.254") is True

    def test_reserved(self):
        assert is_private_ip("0.0.0.0") is True

    def test_invalid_fail_closed(self):
        assert is_private_ip("not-an-ip") is True
        assert is_private_ip("") is True

    def test_loopback_v6(self):
        assert is_private_ip("::1") is True

    def test_link_local_v6(self):
        assert is_private_ip("fe80::1") is True

    def test_public_v6(self):
        assert is_private_ip("2606:4700:4700::1111") is False

    def test_v6_mapped_v4_public(self):
        assert is_private_ip("::ffff:8.8.8.8") is False

    @pytest.mark.parametrize(
        "ip,exp",
        [
            ("10.0.0.1", True),
            ("127.0.0.1", True),
            ("169.254.169.254", True),
            ("0.0.0.0", True),
            ("8.8.8.8", False),
            ("::1", True),
            ("2606:4700:4700::1111", False),
        ],
    )
    def test_parametrized(self, ip, exp):
        assert is_private_ip(ip) is exp


class TestResolveHost:
    def test_success(self):
        mock = [_ai(socket.AF_INET, "1.2.3.4"), _ai(socket.AF_INET, "5.6.7.8")]
        with patch("socket.getaddrinfo", return_value=mock):
            ips = resolve_host("example.com")
        assert "1.2.3.4" in ips and "5.6.7.8" in ips

    def test_dns_failure(self):
        with (
            patch("socket.getaddrinfo", side_effect=socket.gaierror()),
            pytest.raises(SSRFProtectionError, match="DNS"),
        ):
            resolve_host("nope.example.com")

    def test_oserror(self):
        with (
            patch("socket.getaddrinfo", side_effect=OSError()),
            pytest.raises(SSRFProtectionError, match="DNS"),
        ):
            resolve_host("timeout.example.com")

    def test_empty(self):
        with (
            patch("socket.getaddrinfo", return_value=[]),
            pytest.raises(SSRFProtectionError, match="DNS"),
        ):
            resolve_host("empty.example.com")

    def test_skips_invalid(self):
        mock = [
            _ai(socket.AF_INET, "1.2.3.4"),
            (socket.AF_INET, socket.SOCK_STREAM, 0, "", ("bad-ip", 0)),
        ]
        with patch("socket.getaddrinfo", return_value=mock):
            assert resolve_host("mixed.example.com") == ["1.2.3.4"]


class TestValidateUrl:
    def test_http_ok(self):
        with patch(
            "socket.getaddrinfo", return_value=[_ai(socket.AF_INET, "93.184.216.34")]
        ):
            validate_url_against_ssrf("http://example.com/path")

    def test_https_ok(self):
        with patch(
            "socket.getaddrinfo", return_value=[_ai(socket.AF_INET, "93.184.216.34")]
        ):
            validate_url_against_ssrf("https://example.com/api")

    def test_scheme_ftp(self):
        with pytest.raises(SSRFProtectionError, match="scheme"):
            validate_url_against_ssrf("ftp://example.com")

    def test_scheme_file(self):
        with pytest.raises(SSRFProtectionError, match="scheme"):
            validate_url_against_ssrf("file:///etc/passwd")

    def test_no_hostname(self):
        with pytest.raises(SSRFProtectionError, match="hostname"):
            validate_url_against_ssrf("http:///path")

    def test_block_127(self):
        with patch(
            "socket.getaddrinfo", return_value=[_ai(socket.AF_INET, "127.0.0.1")]
        ), pytest.raises(SSRFProtectionError):
            validate_url_against_ssrf("http://localhost/api")

    def test_block_169(self):
        with patch(
            "socket.getaddrinfo", return_value=[_ai(socket.AF_INET, "169.254.169.254")]
        ), pytest.raises(SSRFProtectionError):
            validate_url_against_ssrf("http://169.254.169.254/metadata")

    def test_block_192(self):
        with patch(
            "socket.getaddrinfo", return_value=[_ai(socket.AF_INET, "192.168.0.1")]
        ), pytest.raises(SSRFProtectionError):
            validate_url_against_ssrf("http://192.168.0.1/admin")

    def test_block_10(self):
        with patch(
            "socket.getaddrinfo", return_value=[_ai(socket.AF_INET, "10.0.0.5")]
        ), pytest.raises(SSRFProtectionError):
            validate_url_against_ssrf("http://10.0.0.5/intranet")

    def test_block_0(self):
        with (
            patch("socket.getaddrinfo", return_value=[_ai(socket.AF_INET, "0.0.0.0")]),
            pytest.raises(SSRFProtectionError),
        ):
            validate_url_against_ssrf("http://0.0.0.0/")

    def test_block_v6_lo(self):
        mock = [(socket.AF_INET6, socket.SOCK_STREAM, 0, "", ("::1", 0, 0, 0))]
        with (
            patch("socket.getaddrinfo", return_value=mock),
            pytest.raises(SSRFProtectionError),
        ):
            validate_url_against_ssrf("http://[::1]/api")

    def test_block_v6_mapped(self):
        mock = [
            (socket.AF_INET6, socket.SOCK_STREAM, 0, "", ("::ffff:127.0.0.1", 0, 0, 0))
        ]
        with (
            patch("socket.getaddrinfo", return_value=mock),
            pytest.raises(SSRFProtectionError),
        ):
            validate_url_against_ssrf("http://[::ffff:127.0.0.1]/api")

    def test_dns_fail(self):
        with (
            patch("socket.getaddrinfo", side_effect=socket.gaierror()),
            pytest.raises(SSRFProtectionError, match="DNS"),
        ):
            validate_url_against_ssrf("http://broken.example.com/")

    def test_default_ports(self):
        with patch(
            "socket.getaddrinfo", return_value=[_ai(socket.AF_INET, "93.184.216.34")]
        ):
            validate_url_against_ssrf("http://example.com:80/p")
            validate_url_against_ssrf("https://example.com:443/p")

    def test_block_port_8080(self):
        with pytest.raises(SSRFProtectionError):
            validate_url_against_ssrf("http://example.com:8080/api")

    def test_custom_ports(self):
        with patch(
            "socket.getaddrinfo", return_value=[_ai(socket.AF_INET, "93.184.216.34")]
        ):
            validate_url_against_ssrf(
                "http://example.com:8083/api", allowed_ports={80, 443, 8083}
            )

    def test_block_custom_port(self):
        with pytest.raises(SSRFProtectionError):
            validate_url_against_ssrf("http://example.com:9999/api")

    def test_block_mixed_ips(self):
        mock = [_ai(socket.AF_INET, "93.184.216.34"), _ai(socket.AF_INET, "10.0.0.1")]
        with (
            patch("socket.getaddrinfo", return_value=mock),
            pytest.raises(SSRFProtectionError, match="10.0.0.1"),
        ):
            validate_url_against_ssrf("http://multi.example.com/")

    def test_empty_url(self):
        with pytest.raises(SSRFProtectionError):
            validate_url_against_ssrf("")

    def test_http_no_port(self):
        with patch(
            "socket.getaddrinfo", return_value=[_ai(socket.AF_INET, "93.184.216.34")]
        ):
            validate_url_against_ssrf("http://example.com/path")

    def test_https_no_port(self):
        with patch(
            "socket.getaddrinfo", return_value=[_ai(socket.AF_INET, "93.184.216.34")]
        ):
            validate_url_against_ssrf("https://example.com/path")

    def test_error_is_exception(self):
        assert issubclass(SSRFProtectionError, Exception)
