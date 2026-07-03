"""工具抽象基类定义。

BaseTool 抽象基类，以及内置的 GetContextTool。

sandbox 和 approval 作为可选依赖注入，传入 None 时跳过校验。
所有 I/O 异常包装为 ToolError，由 execute 捕获并转为错误字符串。
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from collections import OrderedDict
from typing import Any

import structlog
from pydantic import BaseModel, ValidationError

from codepilot_foundation.exceptions import ToolError
from codepilot_foundation.protocols._tool import ApprovalProtocol, SandboxProtocol, ToolResult
from codepilot.tools._impl._formatting import (
    AnthropicToolDef,
    OpenAIFunctionDef,
    OpenAIToolDef,
)

logger = structlog.get_logger(__name__)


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

        if idempotency_key is not None and result.success:
            cache_key = f"{self.name}:{idempotency_key}"
            _idempotency_cache[cache_key] = result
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
        return OpenAIToolDef(
            type="function",
            function=OpenAIFunctionDef(
                name=self.name,
                description=self.description,
                parameters=self.get_parameters(),
            ),
        )

    def to_anthropic_format(self) -> AnthropicToolDef:
        return AnthropicToolDef(
            name=self.name,
            description=self.description,
            input_schema=self.get_parameters(),
        )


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
        if self.context_manager is None:
            return ToolResult.ok("Context manager not available")

        try:
            stats = self.context_manager.get_stats()
        except Exception as e:
            logger.exception("获取上下文统计失败")
            raise ToolError(f"获取上下文统计失败: {e}") from e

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


__all__ = [
    "BaseTool",
    "GetContextTool",
]
