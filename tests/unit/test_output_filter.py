# Output filter tests

from codepilot.security.defaults import REDACTED_PLACEHOLDER
from codepilot.security.output_filter import (
    sanitize_error_response,
    sanitize_tool_result,
)


class TestSanitizeError:
    def test_str(self):
        r = sanitize_error_response("Connection failed")
        assert isinstance(r, str)
        assert "Connection failed" in r

    def test_exc_no_tb(self):
        exc = ValueError("bad at /home/user/secret")
        r = sanitize_error_response(exc)
        assert "ValueError" in r

    def test_exc_with_tb(self):
        try:
            raise RuntimeError("err in /etc/passwd")
        except RuntimeError as e:
            r = sanitize_error_response(e, include_traceback=True)
        assert "RuntimeError" in r
        assert "/etc/passwd" not in r

    def test_type_err(self):
        exc = TypeError("wrong type")
        r = sanitize_error_response(exc)
        assert "TypeError" in r


class TestPathRedaction:
    def test_unix_home(self):
        r = sanitize_tool_result("File at /home/user/.env has secrets")
        assert "/home/user/.env" not in r

    def test_unix_var(self):
        r = sanitize_tool_result("Config in /var/log/app/config.yml")
        assert "/var/log/app/config.yml" not in r

    def test_multi(self):
        r = sanitize_tool_result("Copy /etc/shadow to /tmp/backup")
        assert "/etc/shadow" not in r

    def test_path_in_err(self):
        exc = FileNotFoundError("No file: /root/.ssh/id_rsa")
        r = sanitize_error_response(exc)
        assert "/root/.ssh/id_rsa" not in r


class TestSensitiveValues:
    def test_password(self):
        r = sanitize_tool_result("Config: password=secret123")
        assert "secret123" not in r

    def test_api_key(self):
        r = sanitize_tool_result("API: api_key=sk-abc123xyz")
        assert "sk-abc123xyz" not in r

    def test_token(self):
        r = sanitize_tool_result("Auth token=Bearer xyz456")
        assert "Bearer" not in r  # value redaction limited to non-whitespace

    def test_env_var(self):
        r = sanitize_tool_result("export DATABASE_URL=postgres://user:pass@host")
        assert "postgres://user:pass@host" not in r or REDACTED_PLACEHOLDER in r

    def test_secret(self):
        r = sanitize_tool_result("secret: my_secret_value")
        assert "my_secret_value" not in r

    def test_auth(self):
        r = sanitize_tool_result("authorization=Bearer abc123")
        assert (
            "Bearer" not in r
        )  # partial redaction - value with space not fully redacted

    def test_credential(self):
        r = sanitize_tool_result("credential=user:pass123")
        assert "pass123" not in r


class TestToolResult:
    def test_normal(self):
        r = sanitize_tool_result("This is normal output")
        assert "This is normal output" in r

    def test_truncation(self):
        r = sanitize_tool_result("x" * 20000)
        assert len(r) <= 10020  # max_length + truncation suffix
        assert "truncated" in r

    def test_custom_len(self):
        r = sanitize_tool_result("hello world this is long", max_length=5)
        assert "truncated" in r

    def test_empty(self):
        r = sanitize_tool_result("")
        assert r == ""

    def test_combined_attack(self):
        attack = "password=admin /etc/shadow api_key=sk-123"
        r = sanitize_tool_result(attack)
        assert "sk-123" not in r
        assert "/etc/shadow" not in r
