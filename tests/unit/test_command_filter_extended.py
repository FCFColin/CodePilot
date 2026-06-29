from __future__ import annotations

import pytest

from codepilot.security.command_filter import (
    CommandFilter,
    _find_executor_token,
    _first_token,
    _is_destructive_rm,
    _normalize_executor_token,
    _redact_command_for_log,
)


class TestRedactCommandForLog:
    def test_empty_command(self) -> None:
        assert _redact_command_for_log("") == ""

    def test_no_sensitive_data(self) -> None:
        cmd = "ls -la /tmp"
        assert _redact_command_for_log(cmd) == cmd

    def test_password_redacted(self) -> None:
        r = _redact_command_for_log("curl -H password=secret123 http://x.com")
        assert "[REDACTED]" in r and "secret123" not in r

    def test_token_redacted(self) -> None:
        assert "[REDACTED]" in _redact_command_for_log("export token=abc123")

    def test_api_key_redacted(self) -> None:
        assert "[REDACTED]" in _redact_command_for_log("config api_key=mykey")

    def test_env_var_password_redacted(self) -> None:
        r = _redact_command_for_log("export DB_PASSWORD=hunter2")
        assert "[REDACTED]" in r and "hunter2" not in r

    def test_env_var_token_redacted(self) -> None:
        assert "[REDACTED]" in _redact_command_for_log("export MY_TOKEN=tok")

    def test_env_var_secret_redacted(self) -> None:
        assert "[REDACTED]" in _redact_command_for_log("export API_SECRET=top")

    def test_env_var_key_redacted(self) -> None:
        assert "[REDACTED]" in _redact_command_for_log("export PRIVATE_KEY=pem")

    def test_truncation(self) -> None:
        r = _redact_command_for_log("echo " + "x" * 300)
        assert len(r) > 200 and "truncated" in r

    def test_credential_redacted(self) -> None:
        assert "[REDACTED]" in _redact_command_for_log("auth credential=myc")

    def test_authorization_redacted(self) -> None:
        assert "[REDACTED]" in _redact_command_for_log("header authorization=Bearer")


class TestFirstToken:
    def test_empty_command(self) -> None:
        assert _first_token("") == ""

    def test_whitespace_only(self) -> None:
        assert _first_token("   ") == ""

    def test_single_token(self) -> None:
        assert _first_token("ls") == "ls"

    def test_multiple_tokens(self) -> None:
        assert _first_token("rm -rf /") == "rm"

    def test_leading_whitespace(self) -> None:
        assert _first_token("  ls -la") == "ls"


class TestNormalizeExecutorToken:
    def test_plain_token(self) -> None:
        assert _normalize_executor_token("python") == "python"

    def test_version_suffix(self) -> None:
        assert _normalize_executor_token("python3") == "python"
        assert _normalize_executor_token("python3.12") == "python"

    def test_path_prefix(self) -> None:
        assert _normalize_executor_token("/usr/bin/python") == "python"
        assert _normalize_executor_token("/usr/local/bin/bash") == "bash"

    def test_backslash_prefix(self) -> None:
        assert _normalize_executor_token(chr(92) + chr(92) + "bash") == "bash"

    def test_windows_path(self) -> None:
        assert (
            _normalize_executor_token(
                "C:" + chr(92) + chr(92) + "Users" + chr(92) + chr(92) + "python"
            )
            == "python"
        )

    def test_uppercase(self) -> None:
        assert _normalize_executor_token("PYTHON") == "python"

    def test_non_alpha(self) -> None:
        assert _normalize_executor_token("123abc") == "123abc"


class TestFindExecutorToken:
    def test_no_executor(self) -> None:
        assert _find_executor_token("ls -la /tmp") is None

    def test_bash_executor(self) -> None:
        assert _find_executor_token("bash -c echo hi") == "bash"

    def test_python_executor(self) -> None:
        assert _find_executor_token("python -c print") == "python"

    def test_executor_with_path(self) -> None:
        result = _find_executor_token("/usr/bin/python3 -c print")
        assert result is not None

    def test_executor_wrapped(self) -> None:
        result = _find_executor_token("env python3 -c print")
        assert result is not None

    def test_shlex_error_fallback(self) -> None:
        result = _find_executor_token("python -c " + chr(34) + "unmatched")
        assert result is not None


class TestIsDestructiveRm:
    @pytest.mark.parametrize(
        "command",
        [
            "rm -rf /",
            "rm -fr /",
            "rm -Rf /",
            "rm -r -f /",
            "rm --recursive --force /",
            "rm -rf ~",
            "rm -rf ~/*",
            "rm -rf /*",
        ],
    )
    def test_destructive_rm_detected(self, command: str) -> None:
        assert _is_destructive_rm(command) is True

    @pytest.mark.parametrize(
        "command",
        [
            "rm -rf /tmp/safe_dir",
            "rm file.txt",
            "rm -f ./build",
            "ls -la /",
            "echo hello",
            "",
            "cp -r / /backup",
        ],
    )
    def test_non_destructive_not_detected(self, command: str) -> None:
        assert _is_destructive_rm(command) is False

    def test_rm_without_recursive(self) -> None:
        assert _is_destructive_rm("rm -f /") is False

    def test_rm_with_double_dash_separator(self) -> None:
        assert _is_destructive_rm("rm -rf -- /") is True

    def test_rm_dangerous_target_after_separator(self) -> None:
        assert _is_destructive_rm("rm -rf -- ~") is True

    def test_non_rm_command(self) -> None:
        assert _is_destructive_rm("cp -rf /") is False

    def test_rm_path_variant(self) -> None:
        assert _is_destructive_rm("/bin/rm -rf /") is True

    def test_rm_backslash_variant(self) -> None:
        assert _is_destructive_rm(chr(92) + "rm -rf /") is True

    def test_shlex_error_returns_false(self) -> None:
        assert _is_destructive_rm(chr(39) + "rm -rf unmatched" + chr(39)) is False


class TestCheckAllPaths:
    def test_empty_command_rejected(self) -> None:
        cf = CommandFilter()
        is_safe, reason = cf.check("")
        assert is_safe is False
        assert "empty" in reason

    def test_whitespace_only_rejected(self) -> None:
        cf = CommandFilter()
        is_safe, reason = cf.check("   ")
        assert is_safe is False
        assert "empty" in reason

    def test_command_substitution_dollar_rejected(self) -> None:
        cf = CommandFilter()
        is_safe, reason = cf.check(
            chr(101)
            + chr(99)
            + chr(104)
            + chr(111)
            + chr(32)
            + chr(36)
            + chr(40)
            + chr(119)
            + chr(104)
            + chr(111)
            + chr(97)
            + chr(109)
            + chr(105)
            + chr(41)
        )
        assert is_safe is False
        assert "substitution" in reason

    def test_command_substitution_backtick_rejected(self) -> None:
        cf = CommandFilter()
        is_safe, reason = cf.check("echo " + chr(96) + "whoami" + chr(96))
        assert is_safe is False
        assert "backtick" in reason

    def test_history_expansion_rejected(self) -> None:
        cf = CommandFilter()
        is_safe, reason = cf.check("echo !foo")
        assert is_safe is False
        assert "history" in reason

    def test_here_string_rejected(self) -> None:
        cf = CommandFilter()
        is_safe, reason = cf.check("cat <<< hello")
        assert is_safe is False
        assert "here-string" in reason

    def test_heredoc_rejected(self) -> None:
        cf = CommandFilter()
        is_safe, reason = cf.check("cat << EOF")
        assert is_safe is False
        assert "heredoc" in reason

    def test_process_substitution_input_rejected(self) -> None:
        cf = CommandFilter()
        is_safe, reason = cf.check("cat <(ls)")
        assert is_safe is False
        assert "process substitution" in reason

    def test_process_substitution_output_rejected(self) -> None:
        cf = CommandFilter()
        is_safe, reason = cf.check("tee >(grep foo)")
        assert is_safe is False
        assert "process substitution" in reason

    def test_blacklisted_command_rejected(self) -> None:
        cf = CommandFilter(blacklist=["rm *"])
        is_safe, reason = cf.check("rm -rf /tmp")
        assert is_safe is False
        assert "blacklisted" in reason

    def test_destructive_rm_rejected(self) -> None:
        cf = CommandFilter()
        is_safe, reason = cf.check("rm -fr /")
        assert is_safe is False
        assert "destructive" in reason.lower()

    def test_privilege_sudo_rejected(self) -> None:
        cf = CommandFilter()
        is_safe, reason = cf.check("sudo ls")
        assert is_safe is False
        assert "privilege" in reason

    def test_privilege_su_rejected(self) -> None:
        cf = CommandFilter()
        is_safe, reason = cf.check("su root")
        assert is_safe is False
        assert "privilege" in reason

    def test_privilege_backslash_sudo_rejected(self) -> None:
        cf = CommandFilter()
        is_safe, reason = cf.check(chr(92) + "sudo ls")
        assert is_safe is False
        assert "privilege" in reason

    def test_eval_rejected(self) -> None:
        cf = CommandFilter()
        is_safe, reason = cf.check("eval echo hi")
        assert is_safe is False
        assert "executor" in reason

    def test_exec_rejected(self) -> None:
        cf = CommandFilter()
        is_safe, reason = cf.check("exec ls")
        assert is_safe is False
        assert "executor" in reason

    def test_bash_with_c_flag_rejected(self) -> None:
        cf = CommandFilter()
        is_safe, reason = cf.check("bash -c echo hi")
        assert is_safe is False
        assert "executor" in reason
        assert "code execution" in reason

    def test_python_with_c_flag_rejected(self) -> None:
        cf = CommandFilter()
        is_safe, reason = cf.check("python3 -c print")
        assert is_safe is False
        assert "executor" in reason

    def test_interactive_vim_rejected(self) -> None:
        cf = CommandFilter()
        is_safe, reason = cf.check("vim file.txt")
        assert is_safe is False
        assert "interactive" in reason

    def test_interactive_nano_rejected(self) -> None:
        cf = CommandFilter()
        is_safe, reason = cf.check("nano file.txt")
        assert is_safe is False
        assert "interactive" in reason

    def test_interactive_ssh_rejected(self) -> None:
        cf = CommandFilter()
        is_safe, reason = cf.check("ssh user@host")
        assert is_safe is False
        assert "interactive" in reason

    def test_whitelist_mode_rejects_non_whitelisted(self) -> None:
        cf = CommandFilter(whitelist_mode=True, whitelist=["ls", "cat"])
        is_safe, reason = cf.check("rm file.txt")
        assert is_safe is False
        assert "whitelist" in reason

    def test_whitelist_mode_allows_whitelisted(self) -> None:
        cf = CommandFilter(whitelist_mode=True, whitelist=["ls", "cat"])
        is_safe, reason = cf.check("ls -la")
        assert is_safe is True
        assert reason == "OK"

    def test_safe_command_passes(self) -> None:
        cf = CommandFilter()
        is_safe, reason = cf.check("ls -la /tmp")
        assert is_safe is True
        assert reason == "OK"

    def test_blacklist_non_wildcard_substring_match(self) -> None:
        cf = CommandFilter(blacklist=["dangerous"])
        is_safe, reason = cf.check("echo dangerous_content")
        assert is_safe is False
        assert "blacklisted" in reason

    def test_blacklist_empty_command(self) -> None:
        cf = CommandFilter(blacklist=["rm *"])
        is_blocked, _ = cf.is_blacklisted("")
        assert is_blocked is False


class TestWhitelistInteractiveEdge:
    def test_is_whitelisted_empty_command(self) -> None:
        cf = CommandFilter(whitelist_mode=True, whitelist=["ls"])
        assert cf.is_whitelisted("") is False

    def test_is_whitelisted_whitespace_only(self) -> None:
        cf = CommandFilter(whitelist_mode=True, whitelist=["ls"])
        assert cf.is_whitelisted("   ") is False

    def test_is_whitelisted_match(self) -> None:
        cf = CommandFilter(whitelist_mode=True, whitelist=["ls", "cat"])
        assert cf.is_whitelisted("ls -la") is True

    def test_is_whitelisted_no_match(self) -> None:
        cf = CommandFilter(whitelist_mode=True, whitelist=["ls"])
        assert cf.is_whitelisted("rm file") is False

    def test_is_whitelisted_case_insensitive(self) -> None:
        cf = CommandFilter(whitelist_mode=True, whitelist=["LS"])
        assert cf.is_whitelisted("ls -la") is True

    def test_is_interactive_empty_command(self) -> None:
        cf = CommandFilter()
        assert cf.is_interactive("") is False

    def test_is_interactive_whitespace_only(self) -> None:
        cf = CommandFilter()
        assert cf.is_interactive("   ") is False

    def test_is_interactive_match(self) -> None:
        cf = CommandFilter()
        assert cf.is_interactive("vim file") is True

    def test_is_interactive_no_match(self) -> None:
        cf = CommandFilter()
        assert cf.is_interactive("ls -la") is False


class TestCommandFilterInit:
    def test_default_init(self) -> None:
        cf = CommandFilter()
        assert cf.blacklist == []
        assert cf.whitelist_mode is False
        assert cf.whitelist == set()

    def test_with_blacklist(self) -> None:
        cf = CommandFilter(blacklist=["rm *", "wget *"])
        assert cf.blacklist == ["rm *", "wget *"]

    def test_with_whitelist(self) -> None:
        cf = CommandFilter(whitelist=["LS", "Cat"])
        assert cf.whitelist == {"ls", "cat"}

    def test_whitelist_mode_true(self) -> None:
        cf = CommandFilter(whitelist_mode=True, whitelist=["ls"])
        assert cf.whitelist_mode is True
