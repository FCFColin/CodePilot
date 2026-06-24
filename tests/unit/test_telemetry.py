"""telemetry 模块单元测试。

覆盖：setup_telemetry 初始化、shutdown_telemetry 清理、
_inject_trace_id trace_id 注入、trace_span 装饰器、get_tracer 获取、
导出器配置选择。

由于 opentelemetry 可能已安装，测试通过 mock 内部组件避免真实副作用
（如设置全局 TracerProvider）。
"""

from __future__ import annotations

from typing import Any
from unittest import mock

import pytest
import structlog

from codepilot import telemetry

# ---------------------------------------------------------------------------
# Fixture：隔离遥测全局状态
# ---------------------------------------------------------------------------


@pytest.fixture
def isolated_telemetry() -> Any:
    """保存并恢复 _tracer / _provider 全局状态，避免测试间污染。"""
    orig_tracer = telemetry._tracer
    orig_provider = telemetry._provider
    telemetry._tracer = None
    telemetry._provider = None
    yield
    telemetry._tracer = orig_tracer
    telemetry._provider = orig_provider


@pytest.fixture
def clear_contextvars() -> Any:
    """每个测试前后清理 structlog contextvars。"""
    structlog.contextvars.clear_contextvars()
    yield
    structlog.contextvars.clear_contextvars()


# ---------------------------------------------------------------------------
# setup_telemetry 测试
# ---------------------------------------------------------------------------


class TestSetupTelemetry:
    """setup_telemetry 应根据 enabled 和 OTEL 可用性选择 tracer。"""

    def test_disabled_uses_noop_tracer(self, isolated_telemetry: Any) -> None:
        """enabled=False 时应使用 _NoOpTracer，不产生任何开销。"""
        telemetry.setup_telemetry(enabled=False)
        assert isinstance(telemetry._tracer, telemetry._NoOpTracer)
        assert telemetry._provider is None

    def test_enabled_but_otel_unavailable_uses_noop(
        self, isolated_telemetry: Any
    ) -> None:
        """enabled=True 但 OTEL 未安装时应降级为 _NoOpTracer。"""
        with mock.patch.object(telemetry, "_OTEL_AVAILABLE", False):
            telemetry.setup_telemetry(enabled=True, service_name="test-svc")
            assert isinstance(telemetry._tracer, telemetry._NoOpTracer)
            assert telemetry._provider is None

    def test_enabled_with_console_exporter(self, isolated_telemetry: Any) -> None:
        """启用遥测且无 otlp_endpoint 时应使用 ConsoleSpanExporter。"""
        mock_provider = mock.MagicMock()
        mock_tracer = mock.MagicMock()

        with (
            mock.patch.object(telemetry, "_OTEL_AVAILABLE", True),
            mock.patch.object(telemetry, "Resource") as mock_resource_cls,
            mock.patch.object(telemetry, "TracerProvider") as mock_tp_cls,
            mock.patch.object(telemetry, "ConsoleSpanExporter") as mock_console_cls,
            mock.patch.object(telemetry, "BatchSpanProcessor"),
            mock.patch.object(telemetry, "trace") as mock_trace,
        ):
            mock_tp_cls.return_value = mock_provider
            mock_trace.get_tracer.return_value = mock_tracer

            telemetry.setup_telemetry(enabled=True, service_name="codepilot-test")

            # 应创建 Resource 并指定 service.name
            mock_resource_cls.create.assert_called_once()
            # 应创建 TracerProvider
            mock_tp_cls.assert_called_once()
            # 应使用 ConsoleSpanExporter（无 endpoint）
            mock_console_cls.assert_called_once()
            # 应添加 BatchSpanProcessor
            mock_provider.add_span_processor.assert_called_once()
            # 应设置全局 TracerProvider
            mock_trace.set_tracer_provider.assert_called_once_with(mock_provider)
            assert telemetry._provider is mock_provider
            assert telemetry._tracer is mock_tracer

    def test_enabled_with_otlp_endpoint(self, isolated_telemetry: Any) -> None:
        """提供 otlp_endpoint 且 OTLPSpanExporter 可用时应使用 OTLP 导出器。"""
        mock_provider = mock.MagicMock()
        mock_otlp_exporter = mock.MagicMock()

        with (
            mock.patch.object(telemetry, "_OTEL_AVAILABLE", True),
            mock.patch.object(telemetry, "Resource"),
            mock.patch.object(telemetry, "TracerProvider") as mock_tp_cls,
            mock.patch.object(telemetry, "OTLPSpanExporter") as mock_otlp_cls,
            mock.patch.object(telemetry, "BatchSpanProcessor"),
            mock.patch.object(telemetry, "trace"),
        ):
            mock_tp_cls.return_value = mock_provider
            mock_otlp_cls.return_value = mock_otlp_exporter

            telemetry.setup_telemetry(
                enabled=True,
                service_name="codepilot-prod",
                otlp_endpoint="http://localhost:4317",
            )

            # 应使用 OTLPSpanExporter 并传入 endpoint + insecure
            mock_otlp_cls.assert_called_once_with(
                endpoint="http://localhost:4317", insecure=True
            )
            assert telemetry._provider is mock_provider

    def test_otlp_endpoint_but_exporter_unavailable_falls_back_to_console(
        self, isolated_telemetry: Any
    ) -> None:
        """otlp_endpoint 提供但 OTLPSpanExporter 为 None 时应降级为 Console。"""
        mock_provider = mock.MagicMock()

        with (
            mock.patch.object(telemetry, "_OTEL_AVAILABLE", True),
            mock.patch.object(telemetry, "Resource"),
            mock.patch.object(telemetry, "TracerProvider") as mock_tp_cls,
            mock.patch.object(telemetry, "OTLPSpanExporter", None),
            mock.patch.object(telemetry, "ConsoleSpanExporter") as mock_console_cls,
            mock.patch.object(telemetry, "BatchSpanProcessor"),
            mock.patch.object(telemetry, "trace"),
        ):
            mock_tp_cls.return_value = mock_provider

            telemetry.setup_telemetry(
                enabled=True, otlp_endpoint="http://localhost:4317"
            )

            # OTLPSpanExporter 为 None，应降级到 ConsoleSpanExporter
            mock_console_cls.assert_called_once()


# ---------------------------------------------------------------------------
# shutdown_telemetry 测试
# ---------------------------------------------------------------------------


class TestShutdownTelemetry:
    """shutdown_telemetry 应优雅清理 provider 和 tracer。"""

    def test_cleans_up_provider(self, isolated_telemetry: Any) -> None:
        """应调用 provider.shutdown() 并清空全局引用。"""
        mock_provider = mock.MagicMock()
        telemetry._provider = mock_provider
        telemetry._tracer = mock.MagicMock()

        with mock.patch.object(telemetry, "_OTEL_AVAILABLE", True):
            telemetry.shutdown_telemetry()

            mock_provider.shutdown.assert_called_once()
            assert telemetry._provider is None
            assert telemetry._tracer is None

    def test_handles_shutdown_exception(self, isolated_telemetry: Any) -> None:
        """provider.shutdown() 抛异常时应捕获并仍清理全局引用。"""
        mock_provider = mock.MagicMock()
        mock_provider.shutdown.side_effect = RuntimeError("shutdown failed")
        telemetry._provider = mock_provider

        with mock.patch.object(telemetry, "_OTEL_AVAILABLE", True):
            # 不应抛异常
            telemetry.shutdown_telemetry()
            assert telemetry._provider is None
            assert telemetry._tracer is None

    def test_noop_when_not_initialized(self, isolated_telemetry: Any) -> None:
        """未初始化时调用 shutdown 不应抛异常。"""
        telemetry._provider = None
        telemetry._tracer = None
        # 不应抛异常
        telemetry.shutdown_telemetry()
        assert telemetry._provider is None
        assert telemetry._tracer is None


# ---------------------------------------------------------------------------
# _inject_trace_id 测试
# ---------------------------------------------------------------------------


class TestInjectTraceId:
    """_inject_trace_id 应将有效 span 的 trace_id 注入 structlog contextvars。"""

    def test_injects_trace_id_with_valid_span(self, clear_contextvars: Any) -> None:
        """有效 span_context 应将 trace_id 注入 contextvars。"""
        mock_span_context = mock.MagicMock()
        mock_span_context.is_valid = True
        mock_span_context.trace_id = 12345678901234567890

        mock_span = mock.MagicMock()
        mock_span.get_span_context.return_value = mock_span_context

        with (
            mock.patch.object(telemetry, "_OTEL_AVAILABLE", True),
            mock.patch("opentelemetry.trace.get_current_span", return_value=mock_span),
        ):
            telemetry._inject_trace_id(mock_span)

            ctx = structlog.contextvars.get_contextvars()
            assert "trace_id" in ctx
            expected = format(12345678901234567890, "032x")
            assert ctx["trace_id"] == expected

    def test_skips_when_span_context_invalid(self, clear_contextvars: Any) -> None:
        """span_context 无效时不应注入 trace_id。"""
        mock_span_context = mock.MagicMock()
        mock_span_context.is_valid = False
        mock_span = mock.MagicMock()
        mock_span.get_span_context.return_value = mock_span_context

        with (
            mock.patch.object(telemetry, "_OTEL_AVAILABLE", True),
            mock.patch("opentelemetry.trace.get_current_span", return_value=mock_span),
        ):
            telemetry._inject_trace_id(mock_span)

            ctx = structlog.contextvars.get_contextvars()
            assert "trace_id" not in ctx

    def test_noop_when_otel_unavailable(self, clear_contextvars: Any) -> None:
        """OTEL 不可用时应直接返回，不抛异常。"""
        with mock.patch.object(telemetry, "_OTEL_AVAILABLE", False):
            # 不应抛异常（即使 span 为 None）
            telemetry._inject_trace_id(None)

            ctx = structlog.contextvars.get_contextvars()
            assert "trace_id" not in ctx


# ---------------------------------------------------------------------------
# trace_span 装饰器测试
# ---------------------------------------------------------------------------


class TestTraceSpan:
    """trace_span 装饰器应在 OTEL 可用/不可用时均正常工作。"""

    @staticmethod
    def _make_mock_tracer() -> Any:
        """构造 mock tracer，start_as_current_span 返回上下文管理器。"""
        mock_tracer = mock.MagicMock()
        mock_span = mock.MagicMock()
        mock_tracer.start_as_current_span.return_value.__enter__.return_value = (
            mock_span
        )
        mock_tracer.start_as_current_span.return_value.__exit__.return_value = None
        return mock_tracer, mock_span

    @pytest.mark.asyncio
    async def test_creates_span_when_otel_available(self) -> None:
        """OTEL 可用时 trace_span 应通过 tracer 创建 span。"""
        mock_tracer, mock_span = self._make_mock_tracer()

        with (
            mock.patch.object(telemetry, "get_tracer", return_value=mock_tracer),
            mock.patch.object(telemetry, "_inject_trace_id"),
        ):

            @telemetry.trace_span("test_op", key="value")
            async def my_func() -> str:
                return "result"

            result = await my_func()

            assert result == "result"
            mock_tracer.start_as_current_span.assert_called_once_with(
                "test_op", attributes={"key": "value"}
            )

    @pytest.mark.asyncio
    async def test_uses_noop_when_otel_unavailable(self) -> None:
        """OTEL 不可用时 trace_span 应使用 _NoOpTracer，不抛异常。"""
        noop_tracer = telemetry._NoOpTracer()

        with (
            mock.patch.object(telemetry, "get_tracer", return_value=noop_tracer),
            mock.patch.object(telemetry, "_OTEL_AVAILABLE", False),
        ):

            @telemetry.trace_span("test_op")
            async def my_func() -> str:
                return "noop-result"

            result = await my_func()
            assert result == "noop-result"

    @pytest.mark.asyncio
    async def test_records_and_reraises_exception(self) -> None:
        """被装饰函数抛异常时应记录到 span 并重新抛出。"""
        mock_tracer, mock_span = self._make_mock_tracer()

        with (
            mock.patch.object(telemetry, "get_tracer", return_value=mock_tracer),
            mock.patch.object(telemetry, "_OTEL_AVAILABLE", True),
            mock.patch.object(telemetry, "_inject_trace_id"),
        ):

            @telemetry.trace_span("failing_op")
            async def my_func() -> None:
                raise ValueError("test error")

            with pytest.raises(ValueError, match="test error"):
                await my_func()

            mock_span.record_exception.assert_called_once()
            mock_span.set_status.assert_called_once()

    @pytest.mark.asyncio
    async def test_default_span_name_from_function(self) -> None:
        """未指定 name 时应使用函数限定名作为 span 名称。"""
        mock_tracer, _ = self._make_mock_tracer()

        with (
            mock.patch.object(telemetry, "get_tracer", return_value=mock_tracer),
            mock.patch.object(telemetry, "_inject_trace_id"),
        ):

            @telemetry.trace_span()
            async def my_named_func() -> str:
                return "ok"

            await my_named_func()

            call_args = mock_tracer.start_as_current_span.call_args
            span_name = call_args.args[0] if call_args.args else call_args[0][0]
            assert "my_named_func" in span_name


# ---------------------------------------------------------------------------
# get_tracer 测试
# ---------------------------------------------------------------------------


class TestGetTracer:
    """get_tracer 应根据状态返回缓存 tracer 或 no-op tracer。"""

    def test_returns_cached_tracer(self, isolated_telemetry: Any) -> None:
        """_tracer 已设置时应直接返回缓存的 tracer。"""
        mock_tracer = mock.MagicMock()
        telemetry._tracer = mock_tracer

        assert telemetry.get_tracer() is mock_tracer

    def test_returns_noop_when_unavailable(self, isolated_telemetry: Any) -> None:
        """OTEL 不可用且 _tracer 未设置时应返回 _NoOpTracer。"""
        with mock.patch.object(telemetry, "_OTEL_AVAILABLE", False):
            tracer = telemetry.get_tracer("test")
            assert isinstance(tracer, telemetry._NoOpTracer)

    def test_noop_tracer_creates_noop_span(self) -> None:
        """_NoOpTracer 创建的 span 应支持上下文管理器协议。"""
        tracer = telemetry._NoOpTracer()
        span = tracer.start_as_current_span("test")
        with span as s:
            s.set_attribute("key", "value")
            s.record_exception(ValueError("test"))
            s.set_status(None)
            assert s.context is None

    def test_noop_tracer_start_span(self) -> None:
        """_NoOpTracer.start_span 也应返回 _NoOpSpan。"""
        tracer = telemetry._NoOpTracer()
        span = tracer.start_span("test")
        assert isinstance(span, telemetry._NoOpSpan)
