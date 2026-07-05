"""Anthropic Provider 实现。

基于 anthropic Python SDK 原生 Messages API。
支持流式响应、工具调用、思考过程。

特性：
- tenacity 重试（API 调用失败自动重试，指数退避）
- structlog 结构化日志（API Key 不入日志）
- 完整类型注解，异常包装为 ProviderError
"""

from __future__ import annotations

import contextlib
from collections.abc import AsyncIterator
from typing import Any

import anthropic
import httpx
import structlog
from anthropic import AsyncAnthropic
from tenacity import (
    retry,
    retry_if_exception_type,
    stop_after_attempt,
    wait_exponential_jitter,
)

from codepilot_foundation.exceptions import (
    ProviderAuthError,
    ProviderError,
    ProviderRateLimitedError,
    ProviderTimeoutError,
)
from codepilot.providers._config import ProviderConfig
from codepilot.providers._impl._request_builder import (
    convert_messages_anthropic,
    format_assistant_message_anthropic,
    format_tool_result_anthropic,
)
from codepilot.providers._impl._sse_parser import (
    iter_non_stream_anthropic,
    iter_stream_anthropic,
)
from codepilot.providers._resilience import CircuitBreakerError, make_circuit_breaker
from codepilot.providers.base import (
    AgentEvent,
    AnthropicAssistantMessage,
    AnthropicToolResultMessage,
    BaseProvider,
    Message,
    ToolCall,
)

try:
    from codepilot.telemetry import get_tracer
except ImportError:
    get_tracer = lambda: None  # noqa: E731

logger = structlog.get_logger(__name__)


def _map_anthropic_error(err: anthropic.APIError) -> ProviderError:
    """将 Anthropic SDK 异常映射到特定 ProviderError 子类。"""
    if isinstance(err, anthropic.AuthenticationError):
        return ProviderAuthError(f"认证失败: {err}")
    if isinstance(err, anthropic.RateLimitError):
        return ProviderRateLimitedError(f"请求被限流: {err}")
    if isinstance(err, anthropic.APITimeoutError):
        return ProviderTimeoutError(f"请求超时: {err}")
    return ProviderError(f"Anthropic API 调用失败: {err}")


class AnthropicProvider(BaseProvider):
    """Anthropic Provider，基于 anthropic SDK 原生 Messages API。"""

    def __init__(self, config: ProviderConfig) -> None:
        self.config = config
        # 创建异步 Anthropic 客户端
        # max_retries=0 禁用 SDK 内置重试，由 tenacity 统一管理重试
        # 设计理由：显式 timeout 防止网络挂起阻塞 agent，与 OpenAI provider 行为一致
        self.client = AsyncAnthropic(
            api_key=config.api_key.get_secret_value(),
            base_url=config.base_url,
            max_retries=0,
            timeout=httpx.Timeout(
                connect=config.connect_timeout,
                read=config.request_timeout,
                write=10.0,
                pool=5.0,
            ),
        )
        self._circuit_breaker = make_circuit_breaker(
            f"provider-anthropic-{config.base_url or 'default'}"
        )

    def native_tools(self, registry: Any) -> list[dict[str, Any]]:
        """Anthropic provider 使用 Anthropic 原生工具格式。"""
        return list(registry.to_anthropic_format())

    @property
    def tool_result_role(self) -> str:
        """Anthropic 协议工具结果作为 user 消息的 tool_result content block。"""
        return "user"

    async def chat(
        self,
        messages: list[Message],
        tools: list[dict[str, Any]] | None = None,
        system_prompt: str = "",
        stream: bool = True,
    ) -> AsyncIterator[AgentEvent]:
        """发送消息并获取响应，返回 AgentEvent 事件流。

        Raises:
            ProviderError: API 调用或流式解析失败时抛出。
        """
        async for event in self._chat_impl(messages, tools, system_prompt, stream):
            yield event

    async def _chat_impl(  # noqa: PLR0915
        self,
        messages: list[Message],
        tools: list[dict[str, Any]] | None = None,
        system_prompt: str = "",
        stream: bool = True,
    ) -> AsyncIterator[AgentEvent]:
        """chat 的实际实现（由 chat 调用，chat 负责 span 包装）。"""
        tracer = get_tracer()
        span_ctx = (
            tracer.start_as_current_span("anthropic.chat")
            if tracer
            else contextlib.nullcontext()
        )

        with span_ctx as span:
            if tracer is not None:
                span.set_attribute("model", self.config.model)
                span.set_attribute("stream", str(stream))

            # 构建请求消息列表（Anthropic 的 system 是顶层参数，不在 messages 中）
            request_messages = convert_messages_anthropic(messages)

            # 构建请求参数
            kwargs: dict[str, Any] = {
                "model": self.config.model,
                "messages": request_messages,
                "max_tokens": self.config.max_tokens,
                "temperature": self.config.temperature,
                "stream": stream,
            }

            # system_prompt 单独传递（Anthropic 顶层参数）
            # 添加 cache_control 断点以启用 prompt caching（ephemeral 级别）
            if system_prompt:
                kwargs["system"] = [
                    {"type": "text", "text": system_prompt, "cache_control": {"type": "ephemeral"}},
                ]

            # 在第一个用户消息的最后 content block 上添加 cache_control 断点
            if request_messages:
                first_user = None
                for msg in request_messages:
                    if msg.get("role") == "user" and isinstance(msg.get("content"), list):
                        first_user = msg
                        break
                if first_user is not None:
                    content = first_user["content"]
                    if content and isinstance(content[-1], dict):
                        content[-1]["cache_control"] = {"type": "ephemeral"}

            # 工具定义（Anthropic 原生格式：
            # {"name": ..., "description": ..., "input_schema": {...}}）
            if tools:
                kwargs["tools"] = tools

            logger.debug(
                "发起 Anthropic 请求",
                model=self.config.model,
                message_count=len(request_messages),
                stream=stream,
                has_tools=bool(tools),
            )

            # 发起请求（带重试+熔断保护），失败包装为特定 ProviderError 子类
            try:
                response = await self._circuit_breaker.call_async(
                    self._create_message, **kwargs
                )
            except CircuitBreakerError as e:
                logger.exception("熔断器开启，请求被快速拒绝")
                raise ProviderError(f"熔断器开启，请求被拒绝: {e}") from e
            except anthropic.APIError as e:
                logger.exception("Anthropic API 调用失败")
                raise _map_anthropic_error(e) from e

            # 解析响应
            if stream:
                async for event in iter_stream_anthropic(
                    response, self.config.request_timeout
                ):
                    yield event
            else:
                async for event in iter_non_stream_anthropic(response):
                    yield event

    @retry(
        stop=stop_after_attempt(3),
        wait=wait_exponential_jitter(initial=1, max=10, jitter=1),
        retry=retry_if_exception_type(
            (
                anthropic.RateLimitError,
                anthropic.APIConnectionError,
                anthropic.APITimeoutError,
                anthropic.InternalServerError,
            )
        ),
        reraise=True,
    )
    async def _create_message(self, **kwargs: Any) -> Any:
        """发起 messages 请求（带 tenacity 重试）。

        重试策略：最多 3 次，指数退避+抖动（1~10 秒），仅对可重试异常重试。
        """
        return await self.client.messages.create(**kwargs)

    def format_tool_result(
        self,
        role: str,
        tool_call_id: str,
        content: str,
    ) -> AnthropicToolResultMessage:
        """将工具结果格式化为 Anthropic 的 tool_result 消息格式。

        委托给共享模块 format_tool_result_anthropic。
        """
        return format_tool_result_anthropic(role, tool_call_id, content)

    def format_assistant_message(
        self,
        text: str,
        tool_calls: list[ToolCall],
    ) -> AnthropicAssistantMessage:
        """将 assistant 文本与工具调用格式化为 Anthropic assistant 消息。

        委托给共享模块 format_assistant_message_anthropic。
        """
        return format_assistant_message_anthropic(text, tool_calls)


__all__ = ["AnthropicProvider"]
