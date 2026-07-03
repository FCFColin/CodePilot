from __future__ import annotations

import os


def default_blocked_paths() -> list[str]:
    paths = ["/", "/etc", "/usr", "/var", "/sys", "/proc", "/boot", "/root"]
    if os.name != "nt":
        paths.append("~")
    if os.name == "nt":
        for env in (
            "SYSTEMROOT",
            "WINDIR",
            "PROGRAMFILES",
            "PROGRAMFILES(X86)",
            "PROGRAMDATA",
        ):
            val = os.environ.get(env)
            if val and val not in paths:
                paths.append(val)
    return paths


def default_command_blacklist() -> list[str]:
    common = [
        "rm -rf /",
        "rm -rf ~",
        "rm -rf /*",
        "mkfs",
        "dd if=",
        ":(){:|:&};:",
        "chmod -R 777 /",
        "wget * | bash",
        "curl * | sh",
        "shutdown",
        "reboot",
        "init 0",
        "systemctl",
    ]
    if os.name == "nt":
        common += [
            "format ",
            "del /s",
            "del /f",
            "del /q",
            "rd /s",
            "rmdir /s",
            "diskpart",
            "remove-item -recurse",
            "ri -recurse",
            "format-volume",
            "clear-disk",
        ]
    return common


def default_command_whitelist() -> list[str]:
    common = ["echo", "python", "python3", "node", "npm", "pip", "git", "go", "cargo"]
    if os.name == "nt":
        return common + ["dir", "type", "findstr", "where", "cd", "more", "pwd", "printf"]
    return common + ["ls", "cat", "grep", "find", "make"]


SENSITIVE_KEY_PATTERNS: frozenset[str] = frozenset(
    {
        "api_key",
        "apikey",
        "secret",
        "password",
        "token",
        "authorization",
        "credential",
        "private_key",
    }
)

REDACTED_PLACEHOLDER = "[REDACTED]"


__all__ = [
    "default_blocked_paths",
    "default_command_blacklist",
    "default_command_whitelist",
    "SENSITIVE_KEY_PATTERNS",
    "REDACTED_PLACEHOLDER",
]
