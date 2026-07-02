"""共享安全默认值。

将 whitelist/blacklist/sensitive keywords 等安全默认配置集中到单一模块，
各消费者（config.py、sandbox.py、output_filter.py、session/manager.py）统一 import，
确保修改只需改一处。

与 ADR-014 精简方向一致：移除企业级基础设施后，安全默认值仍保持集中管理。
"""

from __future__ import annotations

import os

# ============================================================================
# 路径与命令默认值（config.py 与 sandbox.py 共享）
# ============================================================================


def default_blocked_paths() -> list[str]:
    """平台感知的默认禁止路径（纵深防御，workspace 边界为主防护）。

    Unix 敏感根路径在 Windows 上经 realpath 后无害（不会误伤合法路径）；
    Windows 上额外加入系统目录，使纵深防御在三平台一致。
    """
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
    """平台感知的默认命令黑名单。

    通用条目覆盖 Unix 破坏性命令；Windows 上补充 del/rd/format/diskpart
    及 PowerShell 的 Remove-Item -Recurse 等破坏性命令。
    """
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
    """平台感知的默认命令白名单（白名单模式默认启用）。

    跨平台命令 + 各平台只读/常用命令，确保 Windows 上 dir/type 等可用。
    """
    common = ["echo", "python", "python3", "node", "npm", "pip", "git", "go", "cargo"]
    if os.name == "nt":
        return common + ["dir", "type", "findstr", "where", "cd", "more", "pwd", "printf"]
    return common + ["ls", "cat", "grep", "find", "make"]


# ============================================================================
# 敏感关键词（output_filter.py 与 session/manager.py 共享）
# ============================================================================

# 敏感参数名 / 关键词模式（不区分大小写匹配）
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

# 脱敏占位符
REDACTED_PLACEHOLDER = "[REDACTED]"


__all__ = [
    "default_blocked_paths",
    "default_command_blacklist",
    "default_command_whitelist",
    "SENSITIVE_KEY_PATTERNS",
    "REDACTED_PLACEHOLDER",
]
