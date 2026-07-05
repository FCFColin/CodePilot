"""工具与 UI 回调包装器（装饰器/适配器模式）。

- TrackedToolWrapper：为文件操作工具添加撤销追踪与 Git 自动提交。
- MCPToolWrapper：将 MCP 服务器工具适配为 BaseTool 接口。
- _UICallbackWithCost：在 on_usage 时同步记录到 CostTracker。

从 app.py 抽出以收敛组合根的体量（见 docs/roadmap.md）。
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import TYPE_CHECKING, Any, cast

from codepilot.config import Config
from codepilot.cost.tracker import CostTracker
from codepilot.git import CommitMessageGenerator, GitManager
from codepilot.mcp.client import MCPClientManager
from codepilot.tools.registry import (
    ApprovalProtocol,
    BaseTool,
    SandboxProtocol,
    ToolResult,
)

if TYPE_CHECKING:
    from codepilot.mcp.sandbox_proxy import MCPSandboxProxy

from codepilot_foundation.undo import UndoTracker
from codepilot_tools._impl._formatting import ToolPolicy


class TrackedToolWrapper(BaseTool):
    """工具包装器，为文件操作工具添加撤销追踪与 Git 自动提交功能。

    通过装饰器模式包装原有工具，在执行前记录文件原内容，
    支持撤销操作，而不修改原始工具类的实现。
    执行成功后若启用 Git 自动提交，则调用 GitManager.auto_commit。
    """

    def __init__(
        self,
        tool: BaseTool,
        undo_tracker: UndoTracker,
        workspace_root: str,
        git_manager: GitManager | None = None,
        auto_commit_enabled: bool = False,
    ) -> None:
        """初始化工具包装器。

        Args:
            tool: 被包装的原始工具（WriteFileTool 或 EditFileTool）。
            undo_tracker: 撤销追踪器实例。
            workspace_root: 工作区根目录，用于解析相对路径。
            git_manager: 可选的 GitManager 实例，用于自动提交。
            auto_commit_enabled: 是否启用 Git 自动提交。
        """
        self._tool = tool
        self._undo_tracker = undo_tracker
        self._workspace_root = workspace_root
        self._git_manager = git_manager
        self._auto_commit_enabled = auto_commit_enabled
        self._commit_generator = CommitMessageGenerator()
        # 覆盖类属性，使 name/description 与原始工具一致
        self.name = tool.name
        self.description = tool.description
        # 透传 BaseTool 所需属性，避免 AttributeError
        self.idempotent = tool.idempotent
        self.require_approval_for = getattr(tool, "require_approval_for", None) or None
        self.params_model = getattr(tool, "params_model", None)
        self.prompt_file = getattr(tool, "prompt_file", "")
        self.prompt_content = getattr(tool, "prompt_content", "")
        self.readonly = getattr(tool, "readonly", False)
        self.default_tool_policy = getattr(tool, "default_tool_policy", ToolPolicy.ALLOWED_WITH_PERMISSION)

    def get_parameters(self) -> dict[str, Any]:
        """返回工具参数定义，直接委托给原始工具。"""
        return self._tool.get_parameters()

    async def _execute(
        self,
        arguments: dict[str, Any],
        sandbox: SandboxProtocol | None = None,
        approval: ApprovalProtocol | None = None,
    ) -> ToolResult:
        """执行工具操作，在执行前记录文件原内容，成功后自动提交。

        安全：在读取文件做 undo 追踪前，先通过 sandbox 校验路径，
        确保 workspace 外的绝对路径不会被探测/读取。
        """
        path = arguments.get("path", "")
        abs_path = ""
        is_new_file = False
        if path:
            # 先通过 sandbox 校验路径安全性
            if sandbox is not None:
                vr = sandbox.validate_path(path, operation="write")
                if not vr.is_safe:
                    return ToolResult.fail(f"path validation failed: {vr.reason}")
            # sandbox 校验通过后再解析绝对路径并记录原内容
            try:
                if os.path.isabs(path):
                    abs_path = os.path.realpath(path)
                else:
                    abs_path = os.path.realpath(
                        os.path.join(self._workspace_root, path)
                    )
            except OSError:
                abs_path = path
            # 记录原内容到撤销追踪器
            old_content = self._undo_tracker.read_file(abs_path)
            is_new_file = old_content is None
            self._undo_tracker.push(abs_path, old_content)

        # 委托给原始工具执行（通过 execute 以获得参数校验）
        result = await self._tool.execute(arguments, sandbox, approval)

        # 执行成功后自动提交到 Git
        git_mgr = self._git_manager
        if (
            path
            and self._auto_commit_enabled
            and git_mgr is not None
            and git_mgr.is_git_repo()
            and result.success
            if isinstance(result, ToolResult)
            else not str(result).startswith("Error")
        ):
            # 使用规则生成提交信息
            action = "add" if is_new_file else "update"
            diff_summary = f"{action} {path}"
            commit_message = self._commit_generator.generate(diff_summary)
            await git_mgr.auto_commit(commit_message, [Path(abs_path)])  # type: ignore[union-attr]

        return result

    def to_openai_format(self) -> Any:
        """转换为 OpenAI 格式，委托给原始工具。"""
        return self._tool.to_openai_format()

    def to_anthropic_format(self) -> Any:
        """转换为 Anthropic 格式，委托给原始工具。"""
        return self._tool.to_anthropic_format()


class MCPToolWrapper(BaseTool):
    """MCP 工具包装器，将 MCP 服务器工具适配为 BaseTool 接口。"""

    def __init__(
        self,
        mcp_tool: dict[str, Any],
        mcp_manager: MCPClientManager,
        sandbox_proxy: MCPSandboxProxy | None = None,
    ) -> None:
        self._mcp_tool = mcp_tool
        self._mcp_manager = mcp_manager
        self._sandbox_proxy = sandbox_proxy
        self.name: str = mcp_tool["name"]
        self.description: str = mcp_tool.get("description", "")

    def get_parameters(self) -> dict[str, Any]:
        """返回 MCP 工具的参数定义。"""
        return cast(
            dict[str, Any],
            self._mcp_tool.get(
                "input_schema",
                {
                    "type": "object",
                    "properties": {},
                },
            ),
        )

    async def _execute(
        self,
        arguments: dict[str, Any],
        sandbox: SandboxProtocol | None = None,
        approval: ApprovalProtocol | None = None,
    ) -> ToolResult:
        """调用 MCP 工具，将结果包装为 ToolResult。

        MCPClientManager.call_tool 已返回 ToolResult 对象，直接透传。
        对 str 返回值做向后兼容处理（旧版或 mock 场景）。

        安全：若 approval 可用，调用前需请求用户确认（默认操作类型 mcp_tool）。
        """
        # 审批检查：MCP 工具默认需用户确认
        if approval is not None:
            approved = await approval.request_approval(
                "mcp_tool",
                {"tool_name": self.name, "arguments": arguments},
            )
            if not approved:
                return ToolResult.fail(
                    f"MCP tool '{self.name}' execution was not approved"
                )

        result = await self._mcp_manager.call_tool(self.name, arguments)
        if isinstance(result, ToolResult):
            return result
        # 向后兼容：str 返回值（旧版或测试 mock）
        result_str = str(result)
        if result_str.startswith("Error"):
            return ToolResult.fail(result_str)
        return ToolResult.ok(result_str)


class _UICallbackWithCost:
    """UI 回调包装器，在 on_usage 时同步记录到 CostTracker。"""

    def __init__(
        self, delegate: Any, cost_tracker: CostTracker, config: Config
    ) -> None:
        self._delegate = delegate
        self._cost_tracker = cost_tracker
        self._config = config

    async def on_usage(self, input_tokens: int, output_tokens: int) -> None:
        model = self._config.providers[self._config.provider].model
        self._cost_tracker.record_usage(model, input_tokens, output_tokens)
        await self._delegate.on_usage(input_tokens, output_tokens)

    def __getattr__(self, name: str) -> Any:
        if hasattr(self._delegate, name):
            return getattr(self._delegate, name)
        raise AttributeError(
            f"'{type(self).__name__}' object has no attribute '{name}'"
        )


__all__ = ["TrackedToolWrapper", "MCPToolWrapper", "_UICallbackWithCost"]
