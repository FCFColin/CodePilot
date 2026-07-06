from __future__ import annotations

from typing import TYPE_CHECKING

from codepilot.context.providers.base import ContextProvider

if TYPE_CHECKING:
    from codepilot.repomap import RepoMapper


class RepoMapProvider:
    """将 RepoMapper 包装为 ContextProvider。

    在 AgentLoop 调用 render() 时，通过 query 参数传入当前用户输入，
    使 RepoMap 能针对查询做相关度排序。此处返回通用版，查询相关版本
    由 AgentLoop 在 _build_effective_system_prompt 中处理。
    """

    name = "repo_map"
    description = "Repository structure overview"

    def __init__(self, repo_mapper: object | None = None, workspace_root: str = "") -> None:
        self._repo_mapper = repo_mapper
        self._workspace_root = workspace_root
        self._cached: str = ""

    async def get_content(self) -> str:
        if self._repo_mapper is None:
            return ""
        try:
            from codepilot.repomap import RepoMapper
            if isinstance(self._repo_mapper, RepoMapper):
                text = self._repo_mapper.build_for_query("")
                if text:
                    self._cached = f"## Repository Structure\n{text}"
        except Exception:
            pass
        return self._cached

    async def should_refresh(self) -> bool:
        return True  # 每次迭代可能都需刷新

    def build_with_query(self, query: str) -> str:
        """为特定查询构建 RepoMap（由 AgentLoop 调用）。"""
        if self._repo_mapper is None:
            return ""
        try:
            from codepilot.repomap import RepoMapper
            if isinstance(self._repo_mapper, RepoMapper):
                text = self._repo_mapper.build_for_query(query)
                return f"## Repository Structure\n{text}" if text else ""
        except Exception:
            pass
        return ""
