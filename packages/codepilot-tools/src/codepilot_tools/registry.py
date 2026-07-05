"""工具注册表。

ToolRegistry 注册表管理所有可用工具的注册、查找和格式转换。
"""

from __future__ import annotations

from typing import Any

import structlog

from codepilot_foundation.protocols._tool import ApprovalProtocol, SandboxProtocol, ToolResult
from codepilot_tools._base import BaseTool, GetContextTool
from codepilot_tools._impl._formatting import (
    DEFAULT_APPROVAL_OPS,
    AnthropicToolDef,
    OpenAIToolDef,
    ToolPolicy,
)

logger = structlog.get_logger(__name__)


class ToolRegistry:
    """工具注册表，管理所有可用工具。"""

    def __init__(self) -> None:
        self._tools: dict[str, BaseTool] = {}

    def register(self, tool: BaseTool) -> None:
        """注册工具。同名工具会被覆盖。"""
        logger.debug("注册工具", name=tool.name)
        self._tools[tool.name] = tool

    def get(self, name: str) -> BaseTool | None:
        """按名获取工具，不存在返回 None。"""
        return self._tools.get(name)

    def list_tools(self) -> list[BaseTool]:
        """列出所有已注册工具。"""
        return list(self._tools.values())

    def to_openai_format(self) -> list[OpenAIToolDef]:
        """转换全部工具为 OpenAI function 格式列表。"""
        return [tool.to_openai_format() for tool in self._tools.values()]

    def to_anthropic_format(self) -> list[AnthropicToolDef]:
        """转换全部工具为 Anthropic 原生格式列表。"""
        return [tool.to_anthropic_format() for tool in self._tools.values()]

    def filter_by_policy(self, *, readonly: bool | None = None) -> list[BaseTool]:
        """按工具属性过滤。

        Args:
            readonly: True 仅返回只读工具，False 仅返回可写工具，None 返回全部。
        """
        tools = self.list_tools()
        if readonly is not None:
            tools = [t for t in tools if t.readonly == readonly]
        return tools

    def subset(self, *names: str) -> ToolRegistry:
        """返回仅包含指定工具名称的新注册表。

        Args:
            *names: 要包含的工具名列表。

        Returns:
            新 ToolRegistry 实例（与原注册表隔离，不共享工具对象引用变更）。
        """
        new_registry = ToolRegistry()
        for name in names:
            tool = self._tools.get(name)
            if tool is not None:
                new_registry.register(tool)
        return new_registry

    def get_system_prompt_extensions(self) -> str:
        """返回所有工具的完整 prompt 内容，用于注入 system prompt。
        
        仅返回有 prompt_content 的工具。格式为工具名 + 完整文本。
        """
        parts: list[str] = []
        for tool in self._tools.values():
            content = getattr(tool, "prompt_content", "")
            if content:
                parts.append(f"## {tool.name}\n{content}")
        return "\n\n".join(parts)

    @staticmethod
    def create_default_registry(
        context_manager: Any = None,
        workspace_root: str | None = None,
        require_approval_for: list[str] | None = None,
        audit_logger: Any | None = None,
        question_handler: Any | None = None,
        lsp_manager: Any | None = None,
        browser_session: Any | None = None,
        scheduler_manager: Any | None = None,
    ) -> ToolRegistry:
        """创建包含全部工具的默认注册表。

        Args:
            context_manager: 可选的上下文管理器，注入 GetContextTool。
            workspace_root: 工作区根目录，None 时使用当前目录 "."。
            require_approval_for: 需审批的操作类型列表，None 时使用默认值。
            audit_logger: 可选的审计日志记录器。
            question_handler: 可选的提问处理器，注入 QuestionTool。
            lsp_manager: 可选的 LSP 管理器，注入 LSP 工具。
            browser_session: 可选的浏览器会话，注入 browser_action 工具。
            scheduler_manager: 可选的调度管理器，注入 schedule_cron 工具。

        Returns:
            包含全部工具的 ToolRegistry 实例。
        """
        from codepilot_tools._impl import (
            ApplyPatchTool,
            BrowserActionTool,
            DiagnoseTool,
            EditFileTool,
            FindReferencesTool,
            GotoDefinitionTool,
            HoverTool,
            ListFilesTool,
            PlanTool,
            QuestionTool,
            ReadFileTool,
            ScheduleCronTool,
            SearchCodeTool,
            ShellExecTool,
            SpawnSubagentTool,
            UseSkillTool,
            WebFetchTool,
            WorkspaceSymbolsTool,
            WriteFileTool,
        )

        ws = workspace_root or "."
        rap = (
            require_approval_for
            if require_approval_for is not None
            else list(DEFAULT_APPROVAL_OPS)
        )

        registry = ToolRegistry()
        registry.register(ReadFileTool(workspace_root=ws, require_approval_for=rap))
        registry.register(WriteFileTool(workspace_root=ws, require_approval_for=rap))
        registry.register(EditFileTool(workspace_root=ws, require_approval_for=rap))
        registry.register(ListFilesTool(workspace_root=ws, require_approval_for=rap))
        registry.register(
            ShellExecTool(
                workspace_root=ws, require_approval_for=rap, audit_logger=audit_logger
            )
        )
        registry.register(SearchCodeTool(workspace_root=ws, require_approval_for=rap))
        registry.register(WebFetchTool(audit_logger=audit_logger))
        registry.register(GetContextTool(context_manager=context_manager))
        registry.register(DiagnoseTool(workspace_root=ws))
        registry.register(PlanTool())
        registry.register(QuestionTool(question_handler=question_handler))
        registry.register(ApplyPatchTool(workspace_root=ws, require_approval_for=rap))
        registry.register(UseSkillTool())
        registry.register(SpawnSubagentTool())
        # LSP 工具（可选，multilspy 不可用时降级）
        registry.register(GotoDefinitionTool(lsp_manager=lsp_manager))
        registry.register(HoverTool(lsp_manager=lsp_manager))
        registry.register(FindReferencesTool(lsp_manager=lsp_manager))
        registry.register(WorkspaceSymbolsTool(lsp_manager=lsp_manager))
        # Browser 工具（可选，playwright 不可用时降级）
        registry.register(BrowserActionTool(browser_session=browser_session))
        # Scheduler 工具（可选，apscheduler 不可用时降级）
        registry.register(ScheduleCronTool(scheduler_manager=scheduler_manager))
        logger.info("默认工具注册表已创建", count=len(registry._tools))
        return registry


__all__ = [
    "ApprovalProtocol",
    "BaseTool",
    "DEFAULT_APPROVAL_OPS",
    "GetContextTool",
    "SandboxProtocol",
    "ToolRegistry",
    "ToolResult",
]
