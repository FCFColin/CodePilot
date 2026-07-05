"""Tests for SSRF and path validation fixes."""
import os

import pytest
from codepilot_security.ssrf import (
    is_private_ip,
    validate_url_against_ssrf,
    SSRFProtectionError,
    validate_redirect_url,
    validate_peer_ip,
)
from codepilot_security._path_validator import validate_path, ValidationResult


class TestIsPrivateIP:
    def test_multicast_ipv4_blocked(self):
        assert is_private_ip("224.0.0.1") is True

    def test_multicast_ipv6_blocked(self):
        assert is_private_ip("ff00::1") is True

    def test_public_ip_allowed(self):
        assert is_private_ip("8.8.8.8") is False

    def test_ipv6_mapped_private(self):
        assert is_private_ip("::ffff:10.0.0.1") is True


class TestRedirectValidation:
    def test_redirect_to_private_rejected(self):
        with pytest.raises(SSRFProtectionError):
            validate_redirect_url("http://169.254.169.254/latest/meta-data/")

    def test_redirect_to_public_allowed(self):
        result = validate_redirect_url("https://8.8.8.8/")
        assert result is True

    def test_redirect_invalid_scheme_rejected(self):
        with pytest.raises(SSRFProtectionError):
            validate_redirect_url("file:///etc/passwd")


class TestPeerIPValidation:
    def test_private_peer_rejected(self):
        with pytest.raises(SSRFProtectionError):
            validate_peer_ip("10.0.0.1")

    def test_public_peer_allowed(self):
        result = validate_peer_ip("8.8.8.8")
        assert result is True


class TestNullBytePathValidation:
    def test_null_byte_url_encoded_detected(self):
        result = validate_path(
            "/safe/%00/etc/passwd", "read", "/workspace", ["/workspace"], []
        )
        assert result.is_safe is False
        assert "null" in result.reason or "null byte" in result.reason

    def test_null_byte_raw_detected(self):
        result = validate_path(
            "/safe/\x00/etc/passwd", "read", "/workspace", ["/workspace"], []
        )
        assert result.is_safe is False
        assert "null" in result.reason or "null byte" in result.reason

    def test_normal_path_allowed(self):
        workspace = os.path.normpath(os.path.join(os.getcwd(), "tests"))
        test_file = os.path.join(workspace, "conftest.py")
        result = validate_path(
            test_file, "read", workspace, [workspace], []
        )
        assert result.is_safe is True
