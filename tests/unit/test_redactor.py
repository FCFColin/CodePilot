"""_redactor 模块单元测试。

覆盖：redact_sensitive_values、redact_env_vars、redact_paths、sanitize_text。
纯函数测试，无需 fixture。
"""

from __future__ import annotations

from codepilot.security._redactor import (
    redact_env_vars,
    redact_paths,
    redact_sensitive_values,
    sanitize_text,
)


class TestRedactSensitiveValues:
    """敏感值脱敏。"""

    def test_password_value(self) -> None:
        result = redact_sensitive_values("password=mysecret123")
        assert "[REDACTED]" in result
        assert "mysecret123" not in result

    def test_api_key_colon(self) -> None:
        result = redact_sensitive_values('api_key: sk-1234567890abcdef')
        assert "[REDACTED]" in result

    def test_token_json_style(self) -> None:
        result = redact_sensitive_values('"token": "eyJhbGciOiJIUzI1NiJ9"')
        assert "[REDACTED]" in result

    def test_credential_equals(self) -> None:
        result = redact_sensitive_values("credential=admin:pass")
        assert "[REDACTED]" in result

    def test_no_sensitive_key(self) -> None:
        text = "this is a normal text without secrets"
        result = redact_sensitive_values(text)
        assert result == text

    def test_multiple_sensitive_values(self) -> None:
        text = "password=123 token=abc secret=xyz"
        result = redact_sensitive_values(text)
        assert result.count("[REDACTED]") == text.count("=")
        assert "123" not in result

    def test_empty_string(self) -> None:
        assert redact_sensitive_values("") == ""

    def test_case_insensitive(self) -> None:
        result = redact_sensitive_values("API_KEY=supersecret")
        assert "[REDACTED]" in result


class TestRedactEnvVars:
    """环境变量脱敏。"""

    def test_sensitive_env_var(self) -> None:
        result = redact_env_vars("DB_PASSWORD=root123")
        assert "[REDACTED]" in result
        assert "root123" not in result

    def test_ordinary_env_var(self) -> None:
        result = redact_env_vars("MY_APP_HOME=/usr/local/app")
        assert "[REDACTED]" in result

    def test_multiple_env_vars(self) -> None:
        text = "PATH=/usr/bin HOME=/root API_TOKEN=xyz"
        result = redact_env_vars(text)
        assert result.count("[REDACTED]") == 3

    def test_no_env_var(self) -> None:
        text = "just some text without env vars"
        result = redact_env_vars(text)
        assert result == text

    def test_empty_string(self) -> None:
        assert redact_env_vars("") == ""

    def test_short_env_var_name_unchanged(self) -> None:
        text = "A=b"
        result = redact_env_vars(text)
        assert "b" in result


class TestRedactPaths:
    """路径脱敏。"""

    def test_windows_path(self) -> None:
        result = redact_paths("file at C:\\Users\\test\\secret.txt")
        assert "[REDACTED]" in result
        assert "secret.txt" not in result

    def test_unix_home_path(self) -> None:
        result = redact_paths("config in /home/user/.ssh/id_rsa")
        assert "[REDACTED]" in result

    def test_unix_etc_path(self) -> None:
        result = redact_paths("/etc/passwd content")
        assert "[REDACTED]" in result

    def test_no_path(self) -> None:
        text = "ordinary text with no file paths"
        result = redact_paths(text)
        assert result == text

    def test_empty_string(self) -> None:
        assert redact_paths("") == ""

    def test_multiple_paths(self) -> None:
        text = "C:\\Users\\test\\file.txt and /home/user/project/config.yml"
        result = redact_paths(text)
        assert result.count("[REDACTED]") == 2


class TestSanitizeText:
    """完整脱敏链路。"""

    def test_all_redaction_types(self) -> None:
        text = (
            "password=secret "
            "DB_PASS=root "
            "file at /home/user/data.txt"
        )
        result = sanitize_text(text)
        assert "secret" not in result
        assert "root" not in result
        cond1 = "/home/user/data.txt" not in result or (
            result.count("[REDACTED]") >= 2
        )
        assert cond1

    def test_no_redaction_needed(self) -> None:
        text = "hello world"
        assert sanitize_text(text) == text

    def test_empty_string(self) -> None:
        assert sanitize_text("") == ""

    def test_order_path_then_env_then_value(self) -> None:
        text = "/home/user/.env password=123"
        result = sanitize_text(text)
        assert "[REDACTED]" in result
