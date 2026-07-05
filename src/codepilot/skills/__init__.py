"""Skills 系统（基础版）。

按需加载领域知识，Agent 可通过 use_skill 工具激活技能。
使用 YAML frontmatter 解析 SKILL.md 文件，启动时只解析元信息，
激活时才加载完整 instructions。

参考：cline（frontmatter + 按需加载 + source 区分）、
      opencode（Skill 注册 + 来源 + 权限）。
"""

from __future__ import annotations

from codepilot.skills.registry import (
    SkillInfo,
    SkillRegistry,
    get_default_registry,
)

__all__ = [
    "SkillInfo",
    "SkillRegistry",
    "get_default_registry",
]
