"""OpenAI 兼容 Provider 实现。

基于 openai Python SDK，通过 OpenAI 兼容接口调用任意 OpenAI 兼容 API。
支持流式响应、工具调用、深度思考模式。

特性：
- tenacity 重试（API 调用失败自动重试，指数退避）
- structlog 结构化日志（API Key 不入日志）
- 完整类型注解，异常包装为 ProviderError
"""

from __future__ import annotations

import contextlib
from collections.abc import AsyncIterator
from typing import Any

import httpx
import openai
import structlog
from openai import AsyncOpenAI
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
    convert_messages_openai,
    format_assistant_message_openai,
    format_tool_result_openai,
)
from codepilot.providers._impl._sse_parser import (
    iter_non_stream_openai,
    iter_stream_openai,
)
from codepilot.providers._resilience import CircuitBreakerError, make_circuit_breaker
from codepilot.providers.base import (
    AgentEvent,
    BaseProvider,
    Message,
    OpenAIAssistantMessage,
    OpenAIToolMessage,
)

try:
    from codepilot.telemetry import get_tracer
except ImportError:
    get_tracer = lambda: None  # noqa: E731

logger = structlog.get_logger(__name__)


def _map_openai_error(err: openai.APIError) -> ProviderError:
    """将 OpenAI SDK 异常映射到特定 ProviderError 子类。"""
    if isinstance(err, openai.AuthenticationError):
        return ProviderAuthError(f"认证失败: {err}")
    if isinstance(err, openai.RateLimitError):
        return ProviderRateLimitedError(f"请求被限流: {err}")
    if isinstance(err, openai.APITimeoutError):
        return ProviderTimeoutError(f"请求超时: {err}")
    return ProviderError(f"OpenAI 兼容 API 调用失败: {err}")


class OpenAICompatProvider(BaseProvider):
    """OpenAI 兼容 Provider，基于 openai SDK 的 OpenAI 兼容接口。"""

    def __init__(self, config: ProviderConfig) -> None:
        self.config = config
        # 创建异步 OpenAI 客户端，base_url 指向兼容端点
        # max_retries=0 禁用 SDK 内置重试，由 tenacity 统一管理重试
        logger.debug(
            "OpenAI 兼容 Provider 初始化",
            base_url=config.base_url,
            model=config.model,
        )
        self.client = AsyncOpenAI(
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
            f"provider-openai-{config.base_url or 'default'}"
        )

    async def close(self) -> None:
        """关闭底层 HTTP 客户端，释放连接池。"""
        try:
            await self.client.close()
        except Exception:
            pass

    def native_tools(self, registry: Any) -> list[dict[str, Any]]:
        """OpenAI 兼容 provider 使用 OpenAI function 工具格式。"""
        return list(registry.to_openai_format())

    @property
    def tool_result_role(self) -> str:
        """OpenAI 协议工具结果消息角色为 "tool"。"""
        return "tool"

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
            tracer.start_as_current_span("llm.chat")
            if tracer
            else contextlib.nullcontext()
        )

        with span_ctx as span:
            if tracer is not None:
                span.set_attribute("model", self.config.model)
                span.set_attribute("stream", str(stream))

            # 构建请求消息列表（system_prompt 作为 system 消息）
            request_messages: list[dict[str, Any]] = []
            if system_prompt:
                request_messages.append({"role": "system", "content": system_prompt})
            request_messages.extend(convert_messages_openai(messages))

            # 构建请求参数
            kwargs: dict[str, Any] = {
                "model": self.config.model,
                "messages": request_messages,
                "temperature": self.config.temperature,
                "top_p": self.config.top_p,
                "max_tokens": self.config.max_tokens,
                "stream": stream,
            }

            # 工具定义（OpenAI function 格式：{"type": "function", "function": {...}}）
            if tools:
                kwargs["tools"] = tools

            # 流式响应启用 usage 上报
            # 注意：部分兼容端点不支持 stream_options，若请求失败则不带此参数重试
            if stream:
                kwargs["stream_options"] = {"include_usage": True}

            # 深度思考模式：通过 extra_body 传递
            if self.config.thinking.enabled:
                kwargs["extra_body"] = {"thinking": {"type": "enabled"}}

            logger.debug(
                "发起 OpenAI 兼容请求",
                model=self.config.model,
                message_count=len(request_messages),
                stream=stream,
                has_tools=bool(tools),
            )

            # 发起请求（带重试+熔断保护），失败包装为特定 ProviderError 子类
            # 部分兼容端点不支持 stream_options，若失败则去掉此参数重试
            try:
                response = await self._circuit_breaker.call_async(
                    self._create_completion, **kwargs
                )
            except CircuitBreakerError as e:
                logger.exception("熔断器开启，请求被快速拒绝")
                raise ProviderError(f"熔断器开启，请求被拒绝: {e}") from e
            except openai.APIError as e:
                # 将 OpenAI SDK 异常映射到特定 ProviderError 子类
                provider_err = _map_openai_error(e)
                # 若含 stream_options 且失败，尝试不带 stream_options 重试
                _retryable = (
                    "stream_options" in kwargs
                    and stream
                    and not isinstance(provider_err, ProviderAuthError)
                )
                if _retryable:
                    logger.warning(
                        "stream_options 不被支持，去掉后重试",
                        error=str(e),
                    )
                    kwargs_fallback = {
                        k: v for k, v in kwargs.items() if k != "stream_options"
                    }
                    try:
                        response = await self._circuit_breaker.call_async(
                            self._create_completion, **kwargs_fallback
                        )
                    except openai.APIError as e2:
                        logger.exception("OpenAI 兼容 API 调用失败")
                        raise _map_openai_error(e2) from e2
                else:
                    logger.exception("OpenAI 兼容 API 调用失败")
                    raise provider_err from e

            # 解析响应
            if stream:
                async for event in iter_stream_openai(
                    response, self.config.request_timeout
                ):
                    yield event
            else:
                async for event in iter_non_stream_openai(response):
                    yield event

    @retry(
        stop=stop_after_attempt(3),
        wait=wait_exponential_jitter(initial=1, max=10, jitter=1),
        retry=retry_if_exception_type(
            (
                openai.RateLimitError,
                openai.APIConnectionError,
                openai.APITimeoutError,
                openai.InternalServerError,
            )
        ),
        reraise=True,
    )
    async def _create_completion(self, **kwargs: Any) -> Any:
        """发起 chat completion 请求（带 tenacity 重试）。

        重试策略：最多 3 次，指数退避+抖动（1~10 秒），仅对可重试异常重试。
        """
        return await self.client.chat.completions.create(**kwargs)

    def format_tool_result(
        self,
        role: str,
        tool_call_id: str,
        content: str,
    ) -> OpenAIToolMessage:
        """将工具结果格式化为 OpenAI 的 tool 消息格式。

        Args:
            role: 消息角色（OpenAI 工具结果为 "tool"）。
            tool_call_id: 对应的工具调用 ID。
            content: 工具执行结果文本。

        Returns:
            OpenAI 格式的 tool 消息（TypedDict）：
            {"role": "tool", "tool_call_id": "...", "content": "..."}
        """
        return format_tool_result_openai(role, tool_call_id, content)

    def format_assistant_message(
        self,
        text: str,
        tool_calls: list[Any],
    ) -> OpenAIAssistantMessage:
        """将 assistant 文本与工具调用格式化为 OpenAI assistant 消息。

        Args:
            text: assistant 文本内容（可能为空字符串）。
            tool_calls: ToolCall 列表（可能为空）。

        Returns:
            OpenAI 格式的 assistant 消息（TypedDict）：
            - 无工具调用：{"role": "assistant", "content": text}
            - 有工具调用：{"role": "assistant", "content": text,
                        "tool_calls": [{"id", "type": "function",
                        "function": {"name", "arguments": json字符串}}]}
        """
        return format_assistant_message_openai(text, tool_calls)


__all__ = ["OpenAICompatProvider"]
