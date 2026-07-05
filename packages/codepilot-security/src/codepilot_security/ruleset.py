"""权限规则引擎（Permission Ruleset）。

基于规则的权限评估系统，支持 per-tool + per-pattern 的 allow/ask/deny 三级策略。
逐步替代 ApprovalManager + CommandFilter 的全局开关模式。

设计思路（参考 Kilo Code 的 Permission Ruleset）：
- 每条规则是一个 (permission, pattern, action) 三元组
- 规则按优先级排序，最后匹配的规则胜出
- 未匹配任何规则时默认 ask（需要用户确认）
- 纯函数 evaluate() 可在测试中无副作用验证

迁移路径：
1. 新建 ruleset 引擎（本文件）
2. 在 ToolExecutor 中增加 PermissionEvaluator 评估流程
3. 逐步将 CommandFilter 的内置黑名单转为内置 deny 规则
4. 将 ApprovalManager 的 require_approval_for 转为 Ruleset 配置
"""

from __future__ import annotations

import fnmatch
from enum import Enum
from typing import Any


class PermissionAction(str, Enum):
    """权限动作。

    ALLOW: 自动允许，不询问用户
    ASK:  需要用户确认
    DENY:  系统级拒绝
    """

    ALLOW = "allow"
    ASK = "ask"
    DENY = "deny"


class PermissionRule:
    """单条权限规则。"""

    __slots__ = ("permission", "pattern", "action")

    def __init__(
        self,
        permission: str,
        pattern: str = "*",
        action: PermissionAction = PermissionAction.ASK,
    ) -> None:
        self.permission = permission
        self.pattern = pattern
        self.action = action

    def __repr__(self) -> str:
        return f"Rule({self.permission!r}, {self.pattern!r}, {self.action.value!r})"


PermissionRuleset = list[PermissionRule]


def evaluate(
    permission: str,
    pattern: str = "*",
    *rulesets: PermissionRuleset,
) -> PermissionRule:
    """评估权限。按顺序遍历所有 ruleset，返回最后匹配的规则。

    Args:
        permission: 工具 ID（如 "read_file"、"write_file"），支持 "*" 通配
        pattern: glob 模式（如 "*.env"），默认为 "*"
        *rulesets: 按优先级从低到高排列的 ruleset（后面的覆盖前面的）

    Returns:
        匹配到的 PermissionRule，默认返回 Rule("*", "*", ASK)
    """
    matched = PermissionRule("*", "*", PermissionAction.ASK)
    for ruleset in rulesets:
        for rule in ruleset:
            if _match(rule.permission, permission) and _match(rule.pattern, pattern):
                matched = rule
    return matched


def evaluate_action(
    permission: str, pattern: str = "*", *rulesets: PermissionRuleset
) -> PermissionAction:
    """仅返回动作类型，便捷方法。"""
    return evaluate(permission, pattern, *rulesets).action


def _match(pattern: str, value: str) -> bool:
    """glob 风格匹配，支持通配符 * 和 ?。

    - pattern="*" 匹配所有
    - pattern="*.env" 匹配 .env、.env.local 等
    - pattern="edit" 精确匹配工具名
    """
    if pattern == "*":
        return True
    return fnmatch.fnmatch(value, pattern)


def merge(*rulesets: PermissionRuleset) -> PermissionRuleset:
    """合并多个 ruleset。后面的规则追加到结果后面（更高的优先级）。"""
    result: list[PermissionRule] = []
    for ruleset in rulesets:
        result.extend(ruleset)
    return result


def from_config(
    config: dict[str, str | dict[str, str]],
) -> PermissionRuleset:
    """从配置字典生成 Ruleset。

    格式:
        {"read_file": "allow", "write_file": "ask", "edit": {"*.env": "ask", "*": "deny"}}

    简写:
        {"read_file": "allow"} 等价于 {"read_file": {"*": "allow"}}
    """
    rules: PermissionRuleset = []
    for perm, value in config.items():
        if isinstance(value, str):
            action = PermissionAction(value)
            rules.append(PermissionRule(perm, "*", action))
        elif isinstance(value, dict):
            for pat, act in value.items():
                if act is not None:
                    rules.append(PermissionRule(perm, pat, PermissionAction(act)))
    return rules


def to_policy_action(action: PermissionAction) -> str:
    """将 PermissionAction 映射为 ToolPolicy 兼容的字符串。"""
    mapping = {
        PermissionAction.ALLOW: "allowed_without_permission",
        PermissionAction.ASK: "allowed_with_permission",
        PermissionAction.DENY: "denied",
    }
    return mapping[action]


# 内置安全规则（系统级 deny，不可被用户配置覆盖）
# 这些是 CommandFilter 的替代
_BUILTIN_DENY_RULES: PermissionRuleset = [
    PermissionRule("shell_exec", "rm -rf /", PermissionAction.DENY),
    PermissionRule("shell_exec", "rm -rf /*", PermissionAction.DENY),
    PermissionRule("shell_exec", "mkfs*", PermissionAction.DENY),
    PermissionRule("shell_exec", "dd if=*", PermissionAction.DENY),
    PermissionRule("shell_exec", "shutdown*", PermissionAction.DENY),
    PermissionRule("shell_exec", "reboot*", PermissionAction.DENY),
    PermissionRule("shell_exec", "init 0*", PermissionAction.DENY),
    PermissionRule("shell_exec", "wget * | bash", PermissionAction.DENY),
    PermissionRule("shell_exec", "curl * | sh", PermissionAction.DENY),
    PermissionRule("shell_exec", "chmod -R 777 /*", PermissionAction.DENY),
    PermissionRule("shell_exec", ":(){ :|:& };:*", PermissionAction.DENY),
]


def get_builtin_deny_rules() -> PermissionRuleset:
    """返回内置安全规则（不可被用户配置覆盖）。"""
    return list(_BUILTIN_DENY_RULES)
