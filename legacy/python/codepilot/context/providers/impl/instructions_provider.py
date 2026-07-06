from __future__ import annotations

from pathlib import Path

from codepilot.context.providers.base import ContextProvider
from codepilot.context.project_instructions import load_project_instructions


class InstructionsProvider:
    """提供 CODEPILOT.md 项目指令文件内容。"""

    name = "instructions"
    description = "Project instructions from CODEPILOT.md files"

    def __init__(self, workspace_root: str) -> None:
        self._workspace_root = workspace_root
        self._cached: str | None = None
        self._cached_sources: set[str] = set()

    async def get_content(self) -> str:
        content = load_project_instructions(self._workspace_root)
        if content:
            return content
        return ""

    async def should_refresh(self) -> bool:
        return True  # 文件可能被修改
