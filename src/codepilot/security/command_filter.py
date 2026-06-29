"""命令过滤器 CommandFilter。

对单条 shell 命令进行黑名单、交互式、白名单三重检查。
不含链式命令拆解（由 Sandbox 负责），仅检查单条命令。

黑名单匹配使用 fnmatch，支持 `*` 通配符（如 `wget * | bash`）。
白名单匹配检查命令第一个 token 是否在白名单列表中。
交互式命令检查命令第一个 token 是否在交互式命令集合中。
"""

from __future__ import annotations

import fnmatch
import re
import shlex

import structlog

logger = structlog.get_logger(__name__)

# H-07: Shell 命令日志脱敏
# 匹配 password=、token=、key=、secret= 等 pattern 后跟的值
_SENSITIVE_LOG_PATTERNS = [
    re.compile(
        rf"\b({kw})['\"]?\s*[:=]\s*\S+",
        re.IGNORECASE,
    )
    for kw in (
        "password",
        "passwd",
        "pwd",
        "token",
        "secret",
        "api_key",
        "apikey",
        "access_key",
        "private_key",
        "credential",
        "authorization",
    )
]
# 环境变量赋值中的敏感 key
_SENSITIVE_ENV_PATTERN = re.compile(
    r"\b([A-Z][A-Z0-9_]*(?:PASSWORD|TOKEN|SECRET|KEY|CREDENTIAL)[A-Z0-9_]*)=\S+",
    re.IGNORECASE,
)
_LOG_MAX_LENGTH = 200
_REDACTED = "[REDACTED]"


def _redact_command_for_log(command: str) -> str:
    """脱敏 shell 命令用于日志记录。

    截断至 200 字符，redact 匹配 password=、token=、key= 等敏感 pattern 的值。
    audit JSONL 不受影响（audit_logger 有独立的截断逻辑）。
    """
    if not command:
        return command
    result = command
    for pattern in _SENSITIVE_LOG_PATTERNS:
        result = pattern.sub(lambda m: m.group(1) + "=" + _REDACTED, result)
    result = _SENSITIVE_ENV_PATTERN.sub(lambda m: m.group(1) + "=" + _REDACTED, result)
    if len(result) > _LOG_MAX_LENGTH:
        result = result[:_LOG_MAX_LENGTH] + "...[truncated]"
    return result


# 交互式命令集合：第一个 token 匹配则视为交互式
_INTERACTIVE_COMMANDS: frozenset[str] = frozenset(
    {
        "vim",
        "vi",
        "nano",
        "emacs",
        "less",
        "more",
        "top",
        "htop",
        "man",
        "ssh",
        "telnet",
        "ftp",
    }
)

# 提权命令前缀：禁止以这些 token 开头
_PRIVILEGE_PREFIXES: frozenset[str] = frozenset({"sudo", "su"})

# 命令执行器前缀：带 -c/-e 参数时禁止（代码执行模式）
_COMMAND_EXECUTOR_PREFIXES: frozenset[str] = frozenset(
    {
        "bash",
        "sh",
        "zsh",
        "fish",
        "dash",
        "python",
        "python3",
        "node",
        "ruby",
        "perl",
    }
)

# 无条件禁止的命令执行器（eval/exec 本身就是代码执行）
_UNCONDITIONAL_EXECUTOR_PREFIXES: frozenset[str] = frozenset({"eval", "exec"})

# 破坏性 rm 的危险目标（递归删除这些目标会造成灾难性后果）
_DANGEROUS_RM_TARGETS: frozenset[str] = frozenset({"/", "~", "/*", "~/*", "~/"})


def _first_token(command: str) -> str:
    """提取命令第一个 token（原始大小写），用于前缀匹配。

    命令为空或仅空白时返回空字符串。
    """
    stripped = command.strip()
    if not stripped:
        return ""
    # 按空白拆分取第一个 token
    parts = re.split(r"\s+", stripped, maxsplit=1)
    return parts[0] if parts else ""


def _normalize_executor_token(token: str) -> str:
    """归一化执行器 token：去除路径前缀与版本后缀。

    用于检测命令执行器前缀，防止通过绝对路径或版本后缀绕过。
    例：/usr/bin/python -> python, python3.12 -> python, \\bash -> bash
    """
    # 去除前导反斜杠（bash 转义）
    token = token.lstrip("\\")
    # 提取 basename（兼容 / 与 \\ 分隔符）
    basename = token.replace("\\", "/").rsplit("/", 1)[-1]
    # 去除版本后缀：python3.12 -> python, python3 -> python
    m = re.match(r"^([a-zA-Z]+)[\d.]*$", basename)
    if m:
        return m.group(1).lower()
    return basename.lower()


def _find_executor_token(command: str) -> str | None:
    """在命令所有 token 中查找执行器，返回原始 token 或 None。

    扫描所有 token（不只是第一个）以捕获 env/nice/timeout 等包装器命令。
    对每个 token 归一化（去路径、去版本后缀）后与执行器前缀集合比较。
    """
    try:
        tokens = shlex.split(command)
    except ValueError:
        tokens = re.split(r"\s+", command.strip())
    for tok in tokens:
        if _normalize_executor_token(tok) in _COMMAND_EXECUTOR_PREFIXES:
            return tok
    return None


def _is_destructive_rm(command: str) -> bool:
    """检测破坏性 rm 命令（递归标志 + 危险目标）。

    捕获 rm -fr /, rm -Rf /, rm --recursive --force / 等变体，
    这些可能被字面量黑名单遗漏（黑名单仅匹配 rm -rf / 的固定顺序）。
    """
    try:
        tokens = shlex.split(command)
    except ValueError:
        return False
    if not tokens:
        return False
    # 第一个 token 必须是 rm（或路径到 rm）
    first = tokens[0].lstrip("\\").replace("\\", "/").rsplit("/", 1)[-1].lower()
    if first != "rm":
        return False
    has_recursive = False
    has_dangerous_target = False
    options_ended = False
    for tok in tokens[1:]:
        if options_ended:
            if tok in _DANGEROUS_RM_TARGETS:
                has_dangerous_target = True
            continue
        if tok == "--":
            options_ended = True
            continue
        if tok.startswith("--"):
            if tok == "--recursive":
                has_recursive = True
        elif tok.startswith("-") and len(tok) > 1:
            # 短标志（可能组合：-rf, -fr, -Rf 等）
            stripped = tok[1:]
            if "r" in stripped or "R" in stripped:
                has_recursive = True
        else:
            # 位置参数（目标路径）
            if tok in _DANGEROUS_RM_TARGETS:
                has_dangerous_target = True
    return has_recursive and has_dangerous_target


class CommandFilter:
    """单条命令过滤器。

    可被 Sandbox 内部使用，也可独立使用。check() 方法按
    黑名单 → 提权 → 交互式 → 白名单顺序检查。
    """

    def __init__(
        self,
        blacklist: list[str] | None = None,
        whitelist_mode: bool = False,
        whitelist: list[str] | None = None,
    ) -> None:
        # 黑名单列表（保留原始顺序与大小写，匹配时统一小写处理）
        self.blacklist: list[str] = list(blacklist or [])
        self.whitelist_mode: bool = bool(whitelist_mode)
        # 白名单按第一个 token 匹配，统一小写存储
        self.whitelist: set[str] = {w.lower() for w in (whitelist or [])}

    # ------------------------------------------------------------------
    # 公共 API
    # ------------------------------------------------------------------

    def check(self, command: str) -> tuple[bool, str]:
        """检查单条命令（不含链式拆解，由 Sandbox 负责）。

        Returns:
            (is_safe, reason)。is_safe 为 True 时 reason 为 "OK"。
        """
        if not command or not command.strip():
            return False, "empty command"

        # 0. 命令替换检测
        if "$(" in command:
            return False, "command substitution not allowed: $()"
        if "`" in command:
            return False, "command substitution not allowed: backticks"

        # 0.1 历史展开检测
        if re.search(r"![!$\w]", command):
            return False, "history expansion not allowed"

        # 0.2 Here-string 检测
        if "<<<" in command:
            return False, "here-string not allowed"

        # 0.4 Heredoc 检测（<< 但不是 <<<）
        if re.search(r"<<(?!<)", command):
            return False, "heredoc not allowed: <<"

        # 0.3 进程替换检测
        if "<(" in command or ">(" in command:
            return False, "process substitution not allowed"

        # 1. 黑名单
        blocked, pattern = self.is_blacklisted(command)
        if blocked:
            logger.warning(
                "命令命中黑名单",
                command=_redact_command_for_log(command),
                pattern=pattern,
            )
            return False, f"blacklisted command matches pattern: {pattern}"

        # 1.5 破坏性 rm 命令检测（补充黑名单遗漏的 -fr/-Rf/--recursive 变体）
        if _is_destructive_rm(command):
            logger.warning(
                "拒绝破坏性 rm 命令",
                command=_redact_command_for_log(command),
            )
            return (
                False,
                "destructive rm command not allowed: "
                "recursive flag with dangerous target",
            )

        # 2. 提权命令（sudo / su）
        first = _first_token(command)
        # Strip leading backslashes (in bash, \eval is equivalent to eval)
        first_stripped = first.lstrip("\\")
        if first_stripped.lower() in _PRIVILEGE_PREFIXES:
            logger.warning(
                "拒绝提权命令",
                command=_redact_command_for_log(command),
                prefix=first,
            )
            return False, f"privilege escalation command not allowed: {first}"

        # 2.5 命令执行器检测
        if first_stripped.lower() in _UNCONDITIONAL_EXECUTOR_PREFIXES:
            logger.warning(
                "拒绝命令执行器",
                command=_redact_command_for_log(command),
                prefix=first,
            )
            return False, f"command executor not allowed: {first}"
        executor_tok = _find_executor_token(command)
        if executor_tok is not None and re.search(r"-[ce]\b", command):
            logger.warning(
                "拒绝命令执行器代码执行",
                command=_redact_command_for_log(command),
                prefix=executor_tok,
            )
            return (
                False,
                f"command executor with code execution "
                f"not allowed: {executor_tok} -c/-e",
            )

        # 3. 交互式命令
        if self.is_interactive(command):
            logger.warning(
                "拒绝交互式命令",
                command=_redact_command_for_log(command),
                prefix=first,
            )
            return False, f"interactive command not allowed: {first}"

        # 4. 白名单模式
        if self.whitelist_mode and not self.is_whitelisted(command):
            logger.warning(
                "命令不在白名单",
                command=_redact_command_for_log(command),
                prefix=first,
            )
            return False, f"command not in whitelist: {first}"

        logger.debug("命令校验通过", command=_redact_command_for_log(command))
        return True, "OK"

    def is_blacklisted(self, command: str) -> tuple[bool, str]:
        """检查命令是否命中黑名单。

        黑名单条目支持 `*` 通配符（fnmatch 匹配）；不含通配符的条目
        同时检查"以该条目开头"和"包含该条目"两种情况。

        空白归一化：将连续空白替换为单空格，消除多空格绕过。
        tokenize 匹配：通过 shlex 拆分后重新拼接，消除引号绕过。

        Returns:
            (is_blocked, matched_pattern)。
        """
        if not command:
            return False, ""
        # 空白归一化：将连续空白替换为单空格，消除多空格绕过
        cmd_normalized = re.sub(r"\s+", " ", command.strip())
        # 统一小写比较，避免 rm vs RM 绕过
        cmd_lower = cmd_normalized.lower()
        for pattern in self.blacklist:
            pat_lower = pattern.lower()
            if "*" in pat_lower:
                # 通配符模式：fnmatch 归一化后的命令
                if fnmatch.fnmatch(cmd_lower, pat_lower):
                    return True, pattern
            else:
                # 非通配符：开头匹配 或 子串包含（在归一化后的命令上匹配）
                if cmd_lower.startswith(pat_lower) or pat_lower in cmd_lower:
                    return True, pattern
                # tokenize 匹配：将归一化后的命令拆分为 tokens 后重新拼接匹配
                try:
                    tokens = shlex.split(cmd_normalized)
                    tokenized = " ".join(tokens).lower()
                    if pat_lower in tokenized or tokenized.startswith(pat_lower):
                        return True, pattern
                except ValueError:
                    # shlex 解析失败（如不匹配的引号），跳过 tokenize 匹配
                    pass
        return False, ""

    def is_whitelisted(self, command: str) -> bool:
        """检查命令第一个 token 是否在白名单中。

        白名单模式关闭时也返回 True（调用方应先判断 whitelist_mode）。
        """
        first = _first_token(command)
        if not first:
            return False
        return first.lower() in self.whitelist

    def is_interactive(self, command: str) -> bool:
        """检查命令是否为交互式命令（第一个 token 命中集合）。"""
        first = _first_token(command)
        if not first:
            return False
        return first.lower() in _INTERACTIVE_COMMANDS


__all__ = ["CommandFilter", "_redact_command_for_log"]
