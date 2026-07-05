"""use_skill 工具 — 激活技能并加载领域知识。

Agent 通过此工具按需激活技能，获取技能的完整 instructions 内容。
启动时只解析 frontmatter（不加载完整内容），激活时才加载。

参考：cline 的按需加载设计。
"""

from __future__ import annotations

from typing import Any

import structlog
from pydantic import BaseModel, Field

from codepilot_tools._impl._formatting import ToolPolicy
from codepilot_tools._base import BaseTool
from codepilot_tools.registry import ToolResult

logger = structlog.get_logger(__name__)


class UseSkillParams(BaseModel):
    """use_skill 工具参数模型。"""

    skill_name: str = Field(
        description="要激活的技能名称。使用 list_skills 查看可用技能。"
    )


class UseSkillTool(BaseTool):
    """激活技能工具。

    Agent 调用此工具加载指定技能的完整 instructions 内容。
    技能内容将作为工具结果返回，Agent 应将其纳入上下文。
    """

    name = "use_skill"
    params_model = UseSkillParams
    prompt_file = "use_skill.md"
    readonly = True
    default_tool_policy = ToolPolicy.ALLOWED_WITHOUT_PERMISSION
    description = (
        "激活指定技能并返回其完整指导内容。"
        "技能是按需加载的领域知识，包含特定场景的最佳实践和操作指南。"
        "使用前可先用 list_skills 查看可用技能列表。"
    )

    def __init__(self, skill_registry: Any | None = None) -> None:
        self._skill_registry = skill_registry

    def _get_registry(self) -> Any:
        """获取技能注册表（延迟初始化）。"""
        if self._skill_registry is not None:
            return self._skill_registry
        from codepilot.skills import get_default_registry
        self._skill_registry = get_default_registry()
        return self._skill_registry

    async def _execute(
        self,
        arguments: dict[str, Any],
        sandbox: Any | None = None,
        approval: Any | None = None,
    ) -> ToolResult:
        skill_name = arguments.get("skill_name", "")
        if not skill_name or not skill_name.strip():
            return ToolResult.fail("skill_name parameter is required")

        registry = self._get_registry()
        skill = registry.get_skill(skill_name)
        if skill is None:
            available = [s.name for s in registry.list_skills()]
            hint = f"可用技能: {', '.join(available)}" if available else "暂无可用技能"
            return ToolResult.fail(f"技能 '{skill_name}' 不存在。{hint}")

        instructions = registry.load_instructions(skill_name)
        if instructions is None:
            return ToolResult.fail(f"技能 '{skill_name}' 内容加载失败")

        logger.info(
            "技能已激活",
            name=skill_name,
            source=skill.source,
            instructions_length=len(instructions),
        )

        return ToolResult.ok(
            f"技能 '{skill_name}' 已激活。\n"
            f"来源: {skill.source}\n"
            f"描述: {skill.description}\n"
            f"\n--- 指导内容 ---\n{instructions}"
        )


__all__ = ["UseSkillTool"]
