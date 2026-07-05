"""权限评估器（PermissionEvaluator）。

连接规则引擎（ruleset）与用户审批（ApprovalManager）的桥梁。

职责：
1. 持有 base_rules（系统默认）+ session_rules（会话级覆盖）
2. evaluate(): 纯函数评估，返回动作类型
3. assert_permission(): 需要用户交互时调用 ApprovalManager
"""

from __future__ import annotations

from typing import Any

import structlog

from codepilot_security.approval import ApprovalManager
from codepilot_security.ruleset import (
    PermissionAction,
    PermissionRule,
    PermissionRuleset,
    evaluate as ruleset_evaluate,
    get_builtin_deny_rules,
    merge as merge_rulesets,
)

logger = structlog.get_logger(__name__)


class PermissionEvaluator:
    """权限评估器。

    组合使用方式：
        evaluator = PermissionEvaluator(base_rules, approval)
        
        # 在工具执行前:
        if not await evaluator.assert_permission(tool_name, details):
            return "permission denied"
    """

    def __init__(
        self,
        base_rules: PermissionRuleset | None = None,
        approval: ApprovalManager | None = None,
    ) -> None:
        self._base_rules = base_rules or []
        self._session_rules: PermissionRuleset = []
        self._approval = approval

    @property
    def effective_rules(self) -> PermissionRuleset:
        """完整的有效规则集（内置deny + base + session）。"""
        return merge_rulesets(
            get_builtin_deny_rules(),
            self._base_rules,
            self._session_rules,
        )

    def evaluate(
        self, permission: str, pattern: str = "*"
    ) -> PermissionAction:
        """纯函数评估，不产生副作用。"""
        rule = ruleset_evaluate(permission, pattern, self.effective_rules)
        return rule.action

    async def assert_permission(
        self,
        permission: str,
        details: dict[str, Any] | None = None,
        pattern: str = "*",
    ) -> bool:
        """评估权限并在需要时请求用户确认。

        Returns:
            True 表示允许执行，False 表示拒绝。
        """
        action = self.evaluate(permission, pattern)

        if action == PermissionAction.DENY:
            logger.warning("权限拒绝", permission=permission, pattern=pattern)
            return False

        if action == PermissionAction.ALLOW:
            return True

        if self._approval is None:
            logger.warning(
                "approval_not_injected",
                permission=permission,
            )
            return True

        return await self._approval.request_approval(permission, details or {})

    def add_session_rules(self, rules: PermissionRuleset) -> None:
        """添加会话级规则（如用户临时允许的操作）。"""
        self._session_rules.extend(rules)
