"""Skill 注册表。

管理技能的注册、查找和按需加载。
启动时扫描技能目录并解析 frontmatter（不加载完整内容），
激活时才加载 instructions。

参考 cline 的按需加载设计：
- 启动时只解析 frontmatter（name/description/triggers/source）
- 激活时才加载完整 instructions 内容
- source 区分 global（~/.codepilot/skills/）和 project（.codepilot/skills/）
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

import structlog
import yaml
from pydantic import BaseModel, Field

logger = structlog.get_logger(__name__)


# ============================================================================
# 数据模型
# ============================================================================


class SkillInfo(BaseModel):
    """技能元信息（从 frontmatter 解析）。"""

    name: str = Field(description="技能名称（唯一标识符）")
    description: str = Field(default="", description="技能描述")
    source: str = Field(default="project", description="来源：global 或 project")
    file_path: str = Field(description="SKILL.md 文件路径")
    triggers: list[str] = Field(
        default_factory=list, description="触发关键词列表"
    )
    model_config = {"extra": "allow"}


# ============================================================================
# Frontmatter 解析器
# ============================================================================


_FRONTMATTER_RE = re.compile(
    r"^---\s*\n(.*?)\n---\s*\n(.*)$", re.DOTALL
)


def parse_frontmatter(content: str) -> tuple[dict[str, Any], str]:
    """解析 YAML frontmatter 和正文内容。

    Args:
        content: 文件完整内容。

    Returns:
        (frontmatter_dict, body_text) 元组。无 frontmatter 时返回 ({}, content)。
    """
    match = _FRONTMATTER_RE.match(content)
    if not match:
        return {}, content

    yaml_text = match.group(1)
    body = match.group(2)

    try:
        data = yaml.safe_load(yaml_text)
        if not isinstance(data, dict):
            return {}, content
        return data, body
    except yaml.YAMLError as e:
        logger.warning("frontmatter YAML 解析失败", error=str(e))
        return {}, content


# ============================================================================
# SkillRegistry 注册表
# ============================================================================


class SkillRegistry:
    """技能注册表。

    管理技能的注册、查找和按需加载。

    使用方式：
    ```python
    registry = SkillRegistry()
    registry.scan_directory(".codepilot/skills", source="project")
    registry.scan_directory("~/.codepilot/skills", source="global")
    # 列出可用技能
    skills = registry.list_skills()
    # 激活技能（按需加载 instructions）
    instructions = registry.load_instructions("my-skill")
    ```
    """

    def __init__(self) -> None:
        self._skills: dict[str, SkillInfo] = {}
        self._instructions_cache: dict[str, str] = {}

    def register(self, skill: SkillInfo) -> None:
        """注册技能。同名技能后注册的覆盖先注册的（project 覆盖 global）。"""
        self._skills[skill.name] = skill
        logger.debug("技能已注册", name=skill.name, source=skill.source)

    def scan_directory(
        self, directory: str | Path, source: str = "project"
    ) -> int:
        """扫描目录中的技能文件。

        查找所有 .md 文件，解析 frontmatter 获取技能元信息。
        不加载完整 instructions（按需加载）。

        Args:
            directory: 要扫描的目录路径。
            source: 技能来源（"global" 或 "project"）。

        Returns:
            注册的技能数量。
        """
        dir_path = Path(directory).expanduser()
        if not dir_path.is_dir():
            return 0

        count = 0
        for md_file in sorted(dir_path.glob("**/*.md")):
            try:
                content = md_file.read_text(encoding="utf-8")
                frontmatter, _ = parse_frontmatter(content)
                if not frontmatter:
                    continue

                name = frontmatter.pop("name", md_file.stem)
                description = frontmatter.pop("description", "")
                triggers = frontmatter.pop("triggers", [])

                skill = SkillInfo(
                    name=name,
                    description=description,
                    source=source,
                    file_path=str(md_file),
                    triggers=triggers if isinstance(triggers, list) else [str(triggers)],
                )
                self.register(skill)
                count += 1
            except Exception as e:
                logger.warning(
                    "技能文件解析失败",
                    file=str(md_file),
                    error=str(e),
                )

        if count > 0:
            logger.info("技能目录扫描完成", directory=str(dir_path), count=count)
        return count

    def list_skills(self) -> list[SkillInfo]:
        """列出所有已注册技能。"""
        return list(self._skills.values())

    def get_skill(self, name: str) -> SkillInfo | None:
        """按名获取技能信息。"""
        return self._skills.get(name)

    def load_instructions(self, name: str) -> str | None:
        """按需加载技能的完整 instructions 内容。

        首次加载后缓存，后续直接返回缓存。

        Args:
            name: 技能名称。

        Returns:
            instructions 文本。技能不存在时返回 None。
        """
        if name in self._instructions_cache:
            return self._instructions_cache[name]

        skill = self._skills.get(name)
        if skill is None:
            return None

        try:
            content = Path(skill.file_path).read_text(encoding="utf-8")
            _, body = parse_frontmatter(content)
            self._instructions_cache[name] = body
            logger.info("技能 instructions 已加载", name=name, length=len(body))
            return body
        except Exception as e:
            logger.warning("技能 instructions 加载失败", name=name, error=str(e))
            return None

    def find_by_trigger(self, text: str) -> list[SkillInfo]:
        """根据文本中的关键词查找匹配的技能。

        Args:
            text: 要匹配的文本。

        Returns:
            匹配的技能列表。
        """
        text_lower = text.lower()
        matches: list[SkillInfo] = []
        for skill in self._skills.values():
            for trigger in skill.triggers:
                if trigger.lower() in text_lower:
                    matches.append(skill)
                    break
        return matches

    def format_skill_list(self) -> str:
        """格式化技能列表为可读文本。"""
        if not self._skills:
            return "（暂无可用技能）"

        lines = ["可用技能列表："]
        for skill in sorted(self._skills.values(), key=lambda s: s.name):
            triggers = f" [triggers: {', '.join(skill.triggers)}]" if skill.triggers else ""
            lines.append(
                f"  • {skill.name} ({skill.source}){triggers}: {skill.description}"
            )
        return "\n".join(lines)


# ============================================================================
# 默认注册表单例
# ============================================================================

_default_registry: SkillRegistry | None = None


def get_default_registry() -> SkillRegistry:
    """获取默认技能注册表单例。

    首次调用时扫描以下目录：
    1. 用户级 ~/.codepilot/skills/ (source=global)
    2. 项目级 .codepilot/skills/ (source=project)
    """
    global _default_registry
    if _default_registry is not None:
        return _default_registry

    _default_registry = SkillRegistry()
    # 先扫描 global，再扫描 project（project 覆盖同名 global）
    _default_registry.scan_directory(
        Path.home() / ".codepilot" / "skills", source="global"
    )
    _default_registry.scan_directory(".codepilot/skills", source="project")

    logger.info(
        "默认技能注册表已初始化",
        skill_count=len(_default_registry._skills),
    )
    return _default_registry


def set_default_registry(registry: SkillRegistry) -> None:
    """设置默认注册表（用于测试）。"""
    global _default_registry
    _default_registry = registry


__all__ = [
    "SkillInfo",
    "SkillRegistry",
    "get_default_registry",
    "set_default_registry",
    "parse_frontmatter",
]
