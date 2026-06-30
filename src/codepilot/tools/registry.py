"""工具注册表与基类定义。

定义 SandboxProtocol/ApprovalProtocol 协议接口（Phase 5 实现），
BaseTool 抽象基类，ToolRegistry 注册表，以及内置的 GetContextTool。

sandbox 和 approval 作为可选依赖注入，传入 None 时跳过校验。
所有 I/O 异常包装为 ToolError，由 execute 捕获并转为错误字符串。
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from collections import OrderedDict
from dataclasses import dataclass
from typing import Any, Final, Protocol, TypedDict, runtime_checkable

import structlog
from pydantic import BaseModel, ValidationError

from codepilot.exceptions import ToolError
from codepilot.security.sandbox import ValidationResult

logger = structlog.get_logger(__name__)

# 需审批的默认操作类型
DEFAULT_APPROVAL_OPS: Final[list[str]] = [
    "file_write",
    "file_edit",
    "shell_exec",
    "mcp_tool",
]

# ============================================================================
# Provider 工具定义 TypedDict
# ============================================================================


class OpenAIFunctionDef(TypedDict):
    """OpenAI function 子结构。"""

    name: str
    description: str
    parameters: dict[str, Any]


class OpenAIToolDef(TypedDict):
    """OpenAI 工具定义（type=function 包装层）。"""

    type: str  # "function"
    function: OpenAIFunctionDef


class AnthropicToolDef(TypedDict):
    """Anthropic 工具定义（扁平结构）。"""

    name: str
    description: str
    input_schema: dict[str, Any]


# ============================================================================
# 安全协议接口（Phase 5 实现，此处仅定义协议）
# ============================================================================


@runtime_checkable
class SandboxProtocol(Protocol):
    """沙箱协议，由 Phase 5 的 security/sandbox.py 实现。"""

    def validate_path(self, path: str, operation: str = "read") -> ValidationResult:
        """校验路径是否允许指定操作。

        Args:
            path: 待校验路径（相对或绝对）。
            operation: 操作类型（read/write）。

        Returns:
            ValidationResult。is_safe 为 True 时 reason 为 "OK"。
        """
        ...

    def validate_command(self, command: str) -> ValidationResult:
        """校验 shell 命令是否允许执行。

        Returns:
            ValidationResult。is_safe 为 True 时 reason 为 "OK"。
        """
        ...


@runtime_checkable
class ApprovalProtocol(Protocol):
    """审批协议，由 Phase 5 的 security/approval.py 实现。"""

    async def request_approval(self, operation: str, details: dict[str, Any]) -> bool:
        """请求用户审批操作。

        Args:
            operation: 操作类型（file_write/file_edit/shell_exec）。
            details: 操作详情（path/content/diff/command 等）。

        Returns:
            True 表示批准，False 表示拒绝。
        """
        ...


# ============================================================================
# ToolResult 结构化结果类型
# ============================================================================


@dataclass
class ToolResult:
    """工具执行结果的结构化类型。

    设计理由：字符串前缀判断（result.startswith("Error")）是脆弱的，
    结构化类型比字符串约定更安全、更可维护。

    Attributes:
        success: 操作是否成功。
        data: 成功时的结果文本。
        error: 失败时的错误信息，成功时为 None。
        metadata: 可选的元数据（如文件路径、执行耗时等）。
    """

    success: bool
    data: str = ""
    error: str | None = None
    metadata: dict[str, Any] | None = None

    def __str__(self) -> str:
        """向后兼容：返回 data 或 Error: error 格式。"""
        if self.success:
            return self.data
        return f"Error: {self.error}"

    @staticmethod
    def ok(data: str, **metadata: Any) -> ToolResult:
        """创建成功结果的便捷方法。"""
        meta = dict(metadata) if metadata else None
        return ToolResult(success=True, data=data, metadata=meta)

    @staticmethod
    def fail(error: str, **metadata: Any) -> ToolResult:
        """创建失败结果的便捷方法。"""
        meta = dict(metadata) if metadata else None
        return ToolResult(success=False, error=error, metadata=meta)


# ============================================================================
# BaseTool 抽象基类
# ============================================================================


# 幂等性 Key 缓存（工具级，进程内）
# 相同 idempotency_key 的重复操作返回缓存结果，
# 防止网络重试导致重复写入。参考 Stripe Idempotency-Key 设计。
# 使用 OrderedDict 实现 LRU 淘汰，避免长会话中内存无限增长。
_IDEMPOTENCY_CACHE_MAX_SIZE = 500
_idempotency_cache: OrderedDict[str, ToolResult] = OrderedDict()


class BaseTool(ABC):
    """工具抽象基类。

    所有工具继承此类，实现 execute 方法。
    子类需设置 name 和 description 类属性。
    可选设置 params_model 为 pydantic BaseModel 子类，
    以启用自动参数校验和 JSON Schema 生成。

    幂等性支持：
    - idempotent 属性标记工具是否天然幂等（如 read_file）
    - idempotency_key 参数实现显式幂等性（如 write_file 带相同 key 返回缓存结果）
    """

    name: str = ""
    description: str = ""
    idempotent: bool = False
    api_version: str = "v1"
    params_model: type[BaseModel] | None = None

    def get_parameters(self) -> dict[str, Any]:
        """返回 JSON Schema 参数定义（OpenAI/Anthropic 通用格式）。

        若子类设置了 params_model，自动从 BaseModel 生成 JSON Schema；
        否则需子类自行覆写此方法。
        """
        if self.params_model is not None:
            return self.params_model.model_json_schema()
        return {
            "type": "object",
            "properties": {},
            "additionalProperties": False,
        }

    async def execute(
        self,
        arguments: dict[str, Any],
        sandbox: SandboxProtocol | None = None,
        approval: ApprovalProtocol | None = None,
    ) -> ToolResult:
        """执行工具，返回结构化结果给 LLM。

        若子类设置了 params_model，自动校验参数；
        否则需子类自行处理参数校验。

        幂等性 Key：如果 arguments 中包含 idempotency_key，
        则相同 key 的重复调用返回缓存结果（参考 Stripe Idempotency-Key）。
        这解决了网络重试导致重复写入的问题——LLM 可能因超时重试
        write_file 调用，如果没有幂等性保护，同一文件会被写入两次。

        Args:
            arguments: 工具参数字典（动态结构，无法用单一 TypedDict 描述）。
            sandbox: 可选的沙箱校验器，None 时跳过路径/命令校验。
            approval: 可选的审批器，None 时跳过审批。

        Returns:
            ToolResult 结构化结果。出错时 success 为 False。
        """
        # 幂等性 Key 检查：相同 key 的重复操作返回缓存结果
        idempotency_key = arguments.pop("idempotency_key", None)
        if idempotency_key is not None:
            cache_key = f"{self.name}:{idempotency_key}"
            cached = _idempotency_cache.get(cache_key)
            if cached is not None:
                logger.debug("幂等性缓存命中", tool=self.name, key=idempotency_key)
                return cached

        if self.params_model is not None:
            try:
                params = self.params_model(**arguments)
                arguments = params.model_dump()
            except ValidationError as e:
                return ToolResult.fail(f"参数校验失败: {e}")
        result = await self._execute(arguments, sandbox, approval)

        # 缓存幂等性结果
        if idempotency_key is not None and result.success:
            cache_key = f"{self.name}:{idempotency_key}"
            _idempotency_cache[cache_key] = result
            # LRU 淘汰：超过上限时删除最旧（头部）
            while len(_idempotency_cache) > _IDEMPOTENCY_CACHE_MAX_SIZE:
                _idempotency_cache.popitem(last=False)
            logger.debug("幂等性结果已缓存", tool=self.name, key=idempotency_key)

        return result

    @abstractmethod
    async def _execute(
        self,
        arguments: dict[str, Any],
        sandbox: SandboxProtocol | None = None,
        approval: ApprovalProtocol | None = None,
    ) -> ToolResult:
        """子类实现的实际执行逻辑。"""
        ...

    def to_openai_format(self) -> OpenAIToolDef:
        """转换为 OpenAI function 格式。"""
        return OpenAIToolDef(
            type="function",
            function=OpenAIFunctionDef(
                name=self.name,
                description=self.description,
                parameters=self.get_parameters(),
            ),
        )

    def to_anthropic_format(self) -> AnthropicToolDef:
        """转换为 Anthropic 原生格式。"""
        return AnthropicToolDef(
            name=self.name,
            description=self.description,
            input_schema=self.get_parameters(),
        )


# ============================================================================
# GetContextTool 内置工具
# ============================================================================


class GetContextTool(BaseTool):
    """上下文统计工具，返回当前对话上下文使用情况。

    通过构造函数注入 context_manager 引用（可选）。
    若 context_manager 为 None，返回不可用提示。
    """

    name = "get_context"
    description = (
        "获取当前对话上下文的使用统计，包括总 token 数、最大 token 限制、"
        "占比、消息数量和压缩状态。无需参数。"
    )

    def __init__(self, context_manager: Any = None) -> None:
        self.context_manager = context_manager

    def get_parameters(self) -> dict[str, Any]:
        """无参数。"""
        return {
            "type": "object",
            "properties": {},
            "additionalProperties": False,
        }

    async def _execute(
        self,
        arguments: dict[str, Any],
        sandbox: SandboxProtocol | None = None,
        approval: ApprovalProtocol | None = None,
    ) -> ToolResult:
        """返回上下文统计信息。

        Raises:
            ToolError: context_manager 调用失败时抛出（由调用方捕获）。
        """
        if self.context_manager is None:
            return ToolResult.ok("Context manager not available")

        try:
            # 尝试调用 get_stats() 方法（Phase 6 的 ContextManager 实现）
            stats = self.context_manager.get_stats()
        except Exception as e:
            logger.exception("获取上下文统计失败")
            raise ToolError(f"获取上下文统计失败: {e}") from e

        if isinstance(stats, dict):
            total = stats.get("total_tokens", 0)
            max_tokens = stats.get("max_tokens", 0)
            ratio = (total / max_tokens * 100) if max_tokens else 0.0
            msg_count = stats.get("message_count", 0)
            compression_count = stats.get("compression_count", 0)
            logger.debug("返回上下文统计", total=total, max=max_tokens)
            return ToolResult.ok(
                f"Context stats:\n"
                f"  Total tokens: {total}\n"
                f"  Max tokens: {max_tokens}\n"
                f"  Usage: {ratio:.1f}%\n"
                f"  Messages: {msg_count}\n"
                f"  Compressed: {'yes' if compression_count > 0 else 'no'}"
            )
        return ToolResult.ok(f"Context stats: {stats}")


# ============================================================================
# ToolRegistry 注册表
# ============================================================================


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

    @staticmethod
    def create_default_registry(
        context_manager: Any = None,
        workspace_root: str | None = None,
        require_approval_for: list[str] | None = None,
        audit_logger: Any | None = None,
    ) -> ToolRegistry:
        """创建包含全部 10 个工具的默认注册表。

        Args:
            context_manager: 可选的上下文管理器，注入 GetContextTool。
            workspace_root: 工作区根目录，None 时使用当前目录 "."。
            require_approval_for: 需审批的操作类型列表，None 时使用默认值。

        Returns:
            包含 10 个工具的 ToolRegistry 实例。
        """
        # 延迟导入避免循环依赖
        from codepilot.tools.diagnose import DiagnoseTool
        from codepilot.tools.file_edit import EditFileTool
        from codepilot.tools.file_read import ReadFileTool
        from codepilot.tools.file_write import WriteFileTool
        from codepilot.tools.list_files import ListFilesTool
        from codepilot.tools.plan_tool import PlanTool
        from codepilot.tools.search_code import SearchCodeTool
        from codepilot.tools.shell_exec import ShellExecTool
        from codepilot.tools.web_fetch import WebFetchTool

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
        registry.register(ShellExecTool(workspace_root=ws, require_approval_for=rap, audit_logger=audit_logger))
        registry.register(SearchCodeTool(workspace_root=ws, require_approval_for=rap))
        registry.register(WebFetchTool(audit_logger=audit_logger))
        registry.register(GetContextTool(context_manager=context_manager))
        registry.register(DiagnoseTool(workspace_root=ws))
        registry.register(PlanTool())
        logger.info("默认工具注册表已创建", count=len(registry._tools))
        return registry


__all__ = [
    "SandboxProtocol",
    "ApprovalProtocol",
    "ToolResult",
    "BaseTool",
    "GetContextTool",
    "ToolRegistry",
    "OpenAIFunctionDef",
    "OpenAIToolDef",
    "AnthropicToolDef",
]
