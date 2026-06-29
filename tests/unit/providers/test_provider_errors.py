"""Provider tests - test provider errors."""

from __future__ import annotations

import asyncio
from typing import Any

import anthropic
import httpx
import openai
import pytest
import respx

from codepilot.exceptions import ProviderError
from codepilot.providers.anthropic import AnthropicProvider
from codepilot.providers.base import (
    Done,
    Message,
    TextDelta,
)
from codepilot.providers.openai_compat import OpenAICompatProvider
from codepilot.resilience import CircuitBreakerError
from tests.unit.providers._helpers import *  # noqa: F403


class TestErrorHandling:
    """异常包装测试。"""

    @pytest.mark.parametrize(
        "config_factory,provider_class,url,response_body,error_match",
        [
            pytest.param(
                _provider_config,
                OpenAICompatProvider,
                _DEEPSEEK_URL,
                {"error": {"message": "Internal error", "type": "server_error"}},
                "OpenAI 兼容",
                id="deepseek",
            ),
            pytest.param(
                _anthropic_config,
                AnthropicProvider,
                _ANTHROPIC_URL,
                {
                    "type": "error",
                    "error": {"type": "server_error", "message": "Internal error"},
                },
                "Anthropic",
                id="anthropic",
            ),
        ],
    )
    async def test_api_error_raises_provider_error(
        self,
        monkeypatch: pytest.MonkeyPatch,
        config_factory: Any,
        provider_class: type,
        url: str,
        response_body: dict[str, Any],
        error_match: str,
    ) -> None:
        """API 错误包装为 ProviderError。"""

        async def _instant_sleep(_s: float) -> None:
            pass

        monkeypatch.setattr(asyncio, "sleep", _instant_sleep)

        with respx.mock:
            respx.post(url).mock(return_value=httpx.Response(500, json=response_body))
            provider = provider_class(config_factory())
            with pytest.raises(ProviderError, match=error_match):
                await _collect(provider.chat([Message(role="user", content="hi")]))

    async def test_deepseek_stream_options_fallback(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """stream_options 不被支持时回退移除该参数并重试成功。"""

        provider = OpenAICompatProvider(_provider_config())

        # 构造成功的流式响应
        chunks = [
            {
                "id": "c1",
                "object": "chat.completion.chunk",
                "choices": [
                    {"index": 0, "delta": {"content": "OK"}, "finish_reason": None}
                ],
            },
            {
                "id": "c1",
                "object": "chat.completion.chunk",
                "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
            },
        ]

        call_count = 0

        async def _mock_create_completion(**kwargs: Any) -> Any:
            nonlocal call_count
            call_count += 1
            if call_count == 1:
                # 第一次调用：带 stream_options，抛出 APIError
                assert "stream_options" in kwargs
                raise openai.APIError(
                    message="stream_options not supported",
                    request=None,
                    body=None,
                )
            # 第二次调用：不带 stream_options，返回成功
            assert "stream_options" not in kwargs
            return _mock_stream_response(chunks)

        # 直接 mock _create_completion，绕过 tenacity 重试
        monkeypatch.setattr(provider, "_create_completion", _mock_create_completion)

        events = await _collect(provider.chat([Message(role="user", content="hi")]))
        # 验证回退成功
        assert call_count == 2
        assert isinstance(events[0], TextDelta)
        assert events[0].text == "OK"
        assert isinstance(events[-1], Done)

    async def test_deepseek_stream_options_fallback_both_fail(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """stream_options 回退后仍然失败时抛出 ProviderError。"""

        provider = OpenAICompatProvider(_provider_config())

        call_count = 0

        async def _mock_create_completion(**kwargs: Any) -> Any:
            nonlocal call_count
            call_count += 1
            raise openai.APIError(
                message=f"error on call {call_count}",
                request=None,
                body=None,
            )

        # 直接 mock _create_completion，绕过 tenacity 重试
        monkeypatch.setattr(provider, "_create_completion", _mock_create_completion)

        with pytest.raises(ProviderError, match="OpenAI 兼容"):
            await _collect(provider.chat([Message(role="user", content="hi")]))
        assert call_count == 2


# ============================================================================
# TestProviderDifferences：Provider 差异专项测试
# ============================================================================


class TestErrorResponses:
    """覆盖错误响应处理（429/500/overloaded_error）。"""

    @pytest.mark.parametrize(
        "status_code,error_body",
        [
            pytest.param(
                429,
                {"error": {"message": "Rate limited", "type": "rate_limit"}},
                id="rate_limit_429",
            ),
            pytest.param(
                500,
                {"error": {"message": "Internal error", "type": "server_error"}},
                id="server_error_500",
            ),
            pytest.param(
                503,
                {"error": {"message": "Service unavailable", "type": "server_error"}},
                id="service_unavailable_503",
            ),
        ],
    )
    async def test_openai_error_responses_raise_provider_error(
        self,
        monkeypatch: pytest.MonkeyPatch,
        status_code: int,
        error_body: dict[str, Any],
    ) -> None:
        """OpenAI 各种错误状态码包装为 ProviderError。"""
        monkeypatch.setattr(asyncio, "sleep", _no_sleep)

        with respx.mock:
            respx.post(_DEEPSEEK_URL).mock(
                return_value=httpx.Response(status_code, json=error_body)
            )
            provider = OpenAICompatProvider(_provider_config())
            with pytest.raises(ProviderError, match="OpenAI 兼容"):
                await _collect(
                    provider.chat([Message(role="user", content="hi")], stream=False)
                )

    @pytest.mark.parametrize(
        "status_code,error_type",
        [
            pytest.param(429, "rate_limit_error", id="rate_limit"),
            pytest.param(529, "overloaded_error", id="overloaded"),
            pytest.param(500, "api_error", id="server_error"),
        ],
    )
    async def test_anthropic_error_responses_raise_provider_error(
        self,
        monkeypatch: pytest.MonkeyPatch,
        status_code: int,
        error_type: str,
    ) -> None:
        """Anthropic 各种错误类型包装为 ProviderError。"""
        monkeypatch.setattr(asyncio, "sleep", _no_sleep)

        with respx.mock:
            respx.post(_ANTHROPIC_URL).mock(
                return_value=httpx.Response(
                    status_code,
                    json={
                        "type": "error",
                        "error": {"type": error_type, "message": "Error occurred"},
                    },
                )
            )
            provider = AnthropicProvider(_anthropic_config())
            with pytest.raises(ProviderError, match="Anthropic"):
                await _collect(
                    provider.chat([Message(role="user", content="hi")], stream=False)
                )

    async def test_openai_api_error_without_stream_options(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """非流式请求 APIError 不走 stream_options 回退（覆盖 172-173）。"""
        monkeypatch.setattr(asyncio, "sleep", _no_sleep)

        with respx.mock:
            respx.post(_DEEPSEEK_URL).mock(
                return_value=httpx.Response(
                    401,
                    json={
                        "error": {
                            "message": "Invalid API key",
                            "type": "authentication_error",
                        }
                    },
                )
            )
            provider = OpenAICompatProvider(_provider_config())
            with pytest.raises(ProviderError, match="OpenAI 兼容"):
                await _collect(
                    provider.chat([Message(role="user", content="hi")], stream=False)
                )
            # 401 不可重试，只调用 1 次
            assert respx.calls.call_count == 1


# ============================================================================
# TestMalformedSSE：畸形 SSE 数据处理
# ============================================================================


class _ErrorStreamResponse:
    """模拟流式响应，迭代中抛出 openai.APIError。"""

    def __aiter__(self) -> _ErrorStreamResponse:
        return self

    async def __anext__(self) -> Any:
        raise openai.APIError(
            message="stream error during iteration",
            request=None,
            body=None,
        )


class _AnthropicErrorStreamResponse:
    """模拟 Anthropic 流式响应，迭代中抛出 anthropic.APIError。"""

    def __aiter__(self) -> _AnthropicErrorStreamResponse:
        return self

    async def __anext__(self) -> Any:
        raise anthropic.APIError(
            message="stream error during iteration",
            request=None,
            body=None,
        )


class TestMalformedSSE:
    """覆盖畸形 SSE 数据处理（adversarial）。"""

    async def test_openai_malformed_sse_handled_gracefully(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """OpenAI 畸形 SSE 数据被优雅处理，不抛出异常（adversarial）。"""
        monkeypatch.setattr(asyncio, "sleep", _no_sleep)

        with respx.mock:
            # 返回非 SSE 格式的响应体
            respx.post(_DEEPSEEK_URL).mock(
                return_value=httpx.Response(
                    200,
                    content=b"this is not valid SSE data\n",
                    headers={"content-type": "text/event-stream"},
                )
            )
            provider = OpenAICompatProvider(_provider_config())
            # 畸形 SSE 数据不导致崩溃，流式迭代正常结束（可能无事件）
            events = await _collect(provider.chat([Message(role="user", content="hi")]))
            # 无 ProviderError 抛出即通过；事件列表可能为空
            assert isinstance(events, list)

    async def test_openai_stream_api_error_during_iteration(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """OpenAI 流式迭代中 APIError → ProviderError（覆盖 313-315）。"""
        provider = OpenAICompatProvider(_provider_config())

        async def _mock_create(**kwargs: Any) -> Any:
            return _ErrorStreamResponse()

        monkeypatch.setattr(provider, "_create_completion", _mock_create)

        with pytest.raises(ProviderError, match="流式解析失败"):
            await _collect(provider.chat([Message(role="user", content="hi")]))

    async def test_anthropic_malformed_sse_handled_gracefully(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Anthropic 畸形 SSE 数据被优雅处理，不抛出异常（adversarial）。"""
        monkeypatch.setattr(asyncio, "sleep", _no_sleep)

        with respx.mock:
            respx.post(_ANTHROPIC_URL).mock(
                return_value=httpx.Response(
                    200,
                    content=b"invalid sse data without proper format\n",
                    headers={"content-type": "text/event-stream"},
                )
            )
            provider = AnthropicProvider(_anthropic_config())
            # 畸形 SSE 数据不导致崩溃，流式迭代正常结束（可能无事件）
            events = await _collect(provider.chat([Message(role="user", content="hi")]))
            # 无 ProviderError 抛出即通过；事件列表可能为空
            assert isinstance(events, list)

    async def test_anthropic_stream_api_error_during_iteration(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Anthropic 流式迭代中 APIError → ProviderError（覆盖 299-301）。"""
        provider = AnthropicProvider(_anthropic_config())

        async def _mock_create(**kwargs: Any) -> Any:
            return _AnthropicErrorStreamResponse()

        monkeypatch.setattr(provider, "_create_message", _mock_create)

        with pytest.raises(ProviderError, match="流式解析失败"):
            await _collect(provider.chat([Message(role="user", content="hi")]))


# ============================================================================
# TestAnthropicStreamingEvents：Anthropic 流式事件专项测试
# ============================================================================


class TestRetryBehavior:
    """覆盖 _create_completion 的 tenacity 重试逻辑（lines 152-153, 172-173）。

    验证 wait_exponential_jitter + retry_if_exception_type 行为：
    - 可重试异常（RateLimitError/InternalServerError）触发重试
    - 不可重试异常（BadRequestError）立即传播
    - 重试 3 次后仍失败则抛出原始异常
    """

    async def test_openai_retry_on_rate_limit(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """RateLimitError 触发重试，3 次后抛出 ProviderError（覆盖 retry 逻辑）。"""
        monkeypatch.setattr(asyncio, "sleep", _no_sleep)

        with respx.mock:
            respx.post(_DEEPSEEK_URL).mock(
                return_value=httpx.Response(
                    429,
                    json={"error": {"message": "Rate limited", "type": "rate_limit"}},
                )
            )
            provider = OpenAICompatProvider(_provider_config())
            with pytest.raises(ProviderError, match="OpenAI 兼容"):
                await _collect(
                    provider.chat([Message(role="user", content="hi")], stream=False)
                )
            # 3 次重试
            assert respx.calls.call_count == 3

    async def test_openai_retry_on_internal_server_error(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """InternalServerError 触发重试，3 次后抛出 ProviderError。"""
        monkeypatch.setattr(asyncio, "sleep", _no_sleep)

        with respx.mock:
            respx.post(_DEEPSEEK_URL).mock(
                return_value=httpx.Response(
                    500,
                    json={
                        "error": {"message": "Internal error", "type": "server_error"}
                    },
                )
            )
            provider = OpenAICompatProvider(_provider_config())
            with pytest.raises(ProviderError, match="OpenAI 兼容"):
                await _collect(
                    provider.chat([Message(role="user", content="hi")], stream=False)
                )
            assert respx.calls.call_count == 3

    async def test_openai_non_retryable_exception_no_retry(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """BadRequestError 不可重试，立即抛出（覆盖 retry_if_exception_type 过滤）。"""
        monkeypatch.setattr(asyncio, "sleep", _no_sleep)

        with respx.mock:
            respx.post(_DEEPSEEK_URL).mock(
                return_value=httpx.Response(
                    400,
                    json={
                        "error": {
                            "message": "Bad request",
                            "type": "invalid_request_error",
                        }
                    },
                )
            )
            provider = OpenAICompatProvider(_provider_config())
            with pytest.raises(ProviderError, match="OpenAI 兼容"):
                await _collect(
                    provider.chat([Message(role="user", content="hi")], stream=False)
                )
            # 不可重试异常只调用 1 次
            assert respx.calls.call_count == 1

    async def test_openai_retry_succeeds_on_second_attempt(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """第一次 RateLimitError，第二次成功，验证重试后恢复。"""
        sleep_calls: list[float] = []

        async def _record_sleep(s: float) -> None:
            sleep_calls.append(s)

        monkeypatch.setattr(asyncio, "sleep", _record_sleep)

        resp = {
            "id": "c1",
            "object": "chat.completion",
            "choices": [
                {
                    "index": 0,
                    "message": {"role": "assistant", "content": "恢复成功"},
                    "finish_reason": "stop",
                }
            ],
            "usage": {"prompt_tokens": 5, "completion_tokens": 3, "total_tokens": 8},
        }

        with respx.mock:
            route = respx.post(_DEEPSEEK_URL).mock(
                side_effect=[
                    httpx.Response(
                        429,
                        json={
                            "error": {"message": "Rate limited", "type": "rate_limit"}
                        },
                    ),
                    _json_response(resp),
                ]
            )
            provider = OpenAICompatProvider(_provider_config())
            events = await _collect(
                provider.chat([Message(role="user", content="hi")], stream=False)
            )
            assert route.call_count == 2
            # 验证有重试 sleep 调用（wait_exponential_jitter）
            assert len(sleep_calls) >= 1
            assert isinstance(events[1], TextDelta)
            assert events[1].text == "恢复成功"

    async def test_anthropic_retry_on_rate_limit(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Anthropic RateLimitError 触发重试，3 次后抛出 ProviderError。"""
        monkeypatch.setattr(asyncio, "sleep", _no_sleep)

        with respx.mock:
            respx.post(_ANTHROPIC_URL).mock(
                return_value=httpx.Response(
                    429,
                    json={
                        "type": "error",
                        "error": {
                            "type": "rate_limit_error",
                            "message": "Rate limited",
                        },
                    },
                )
            )
            provider = AnthropicProvider(_anthropic_config())
            with pytest.raises(ProviderError, match="Anthropic"):
                await _collect(
                    provider.chat([Message(role="user", content="hi")], stream=False)
                )
            assert respx.calls.call_count == 3

    async def test_anthropic_non_retryable_exception_no_retry(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Anthropic BadRequestError 不可重试，立即抛出。"""
        monkeypatch.setattr(asyncio, "sleep", _no_sleep)

        with respx.mock:
            respx.post(_ANTHROPIC_URL).mock(
                return_value=httpx.Response(
                    400,
                    json={
                        "type": "error",
                        "error": {
                            "type": "invalid_request_error",
                            "message": "Bad request",
                        },
                    },
                )
            )
            provider = AnthropicProvider(_anthropic_config())
            with pytest.raises(ProviderError, match="Anthropic"):
                await _collect(
                    provider.chat([Message(role="user", content="hi")], stream=False)
                )
            assert respx.calls.call_count == 1


# ============================================================================
# TestCircuitBreakerIntegration：熔断器集成测试
# ============================================================================


class TestCircuitBreakerIntegration:
    """覆盖 aiobreaker CircuitBreakerError → ProviderError 转换。"""

    async def test_openai_circuit_open_raises_provider_error(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """熔断器开启时抛出 ProviderError。"""
        provider = OpenAICompatProvider(_provider_config())

        async def _raise_circuit_open(*args: Any, **kwargs: Any) -> Any:
            raise CircuitBreakerError("熔断器开启", None)

        monkeypatch.setattr(
            provider._circuit_breaker, "call_async", _raise_circuit_open
        )

        with pytest.raises(ProviderError, match="熔断器"):
            await _collect(provider.chat([Message(role="user", content="hi")]))

    async def test_anthropic_circuit_open_raises_provider_error(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Anthropic 熔断器开启时抛出 ProviderError。"""
        provider = AnthropicProvider(_anthropic_config())

        async def _raise_circuit_open(*args: Any, **kwargs: Any) -> Any:
            raise CircuitBreakerError("熔断器开启", None)

        monkeypatch.setattr(
            provider._circuit_breaker, "call_async", _raise_circuit_open
        )

        with pytest.raises(ProviderError, match="熔断器"):
            await _collect(provider.chat([Message(role="user", content="hi")]))

    def test_openai_provider_creates_circuit_breaker(self) -> None:
        """OpenAICompatProvider 初始化时创建熔断器。"""
        provider = OpenAICompatProvider(_provider_config())
        assert provider._circuit_breaker is not None
        assert "provider-openai-" in provider._circuit_breaker.name

    def test_anthropic_provider_creates_circuit_breaker(self) -> None:
        """AnthropicProvider 初始化时创建熔断器。"""
        provider = AnthropicProvider(_anthropic_config())
        assert provider._circuit_breaker is not None
        assert "provider-anthropic-" in provider._circuit_breaker.name


# ============================================================================
# TestStreamingStallProtection：流式响应 stall 保护
# ============================================================================


class _SlowStreamResponse:
    """模拟慢速流式响应，__anext__ 延迟返回触发 TimeoutError。"""

    def __init__(
        self, delay: float, chunks: list[dict[str, Any]] | None = None
    ) -> None:
        self._delay = delay
        self._chunks = chunks or []

    def __aiter__(self) -> _SlowStreamResponse:
        return self

    async def __anext__(self) -> Any:
        await asyncio.sleep(self._delay)
        if not self._chunks:
            raise StopAsyncIteration
        chunk_data = self._chunks.pop(0)
        chunk = _MockStreamChunk(chunk_data)
        raw_choices = chunk_data.get("choices", [])
        chunk._data["choices"] = [_MockStreamChoice(c) for c in raw_choices]
        return chunk


class _SlowAnthropicStreamResponse:
    """模拟慢速 Anthropic 流式响应。"""

    def __init__(self, delay: float) -> None:
        self._delay = delay

    def __aiter__(self) -> _SlowAnthropicStreamResponse:
        return self

    async def __anext__(self) -> Any:
        await asyncio.sleep(self._delay)
        raise StopAsyncIteration
