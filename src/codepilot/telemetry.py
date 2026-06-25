"""OpenTelemetry 分布式追踪集成模块。

为什么需要分布式追踪？
    在企业环境中，单次用户请求可能跨越多个服务（CLI → LLM Provider → 工具执行），
    传统日志难以串联完整调用链。OpenTelemetry 提供标准化的 trace/span 语义，
    可与 Jaeger、Zipkin、Datadog 等后端集成，实现：
    1. 端到端请求链路可视化
    2. 工具调用耗时分析与瓶颈定位
    3. 异常根因快速追溯
    4. SLO/SLA 监控与告警

为什么设计为可选依赖？
    OpenTelemetry 并非所有用户都需要（个人开发者、内网部署等场景），
    将其作为可选依赖（pip install codepilot-cli[otel]）可保持核心包轻量，
    同时通过 graceful degradation 确保未安装时一切正常运行。

环境变量控制：
    CODEPILOT_OTEL_ENABLED=1|true|yes 启用追踪，默认关闭。
    CODEPILOT_OTEL_ENDPOINT 指定 OTLP gRPC endpoint（如 http://localhost:4317），
    未指定时使用 ConsoleSpanExporter 便于开发调试。
"""

from __future__ import annotations

import functools
from collections.abc import Callable
from typing import Any

import structlog

logger = structlog.get_logger(__name__)

# 标记 OpenTelemetry 包是否可用
_OTEL_AVAILABLE: bool = False

try:
    from opentelemetry import trace
    from opentelemetry.sdk.resources import Resource
    from opentelemetry.sdk.trace import TracerProvider
    from opentelemetry.sdk.trace.export import BatchSpanProcessor, ConsoleSpanExporter

    try:
        from opentelemetry.exporter.otlp.proto.grpc.trace_exporter import (
            OTLPSpanExporter,
        )
    except ImportError:
        # otlp grpc exporter 不可用时降级，仅使用 ConsoleSpanExporter
        OTLPSpanExporter = None  # type: ignore[assignment,misc]

    _OTEL_AVAILABLE = True
except ImportError:
    # OpenTelemetry 未安装，提供 no-op 实现
    pass


# ---------------------------------------------------------------------------
# 全局 tracer 引用（no-op 或真实 tracer）
# ---------------------------------------------------------------------------
_tracer: Any = None
_provider: Any = None


# ---------------------------------------------------------------------------
# No-op 占位类（当 OpenTelemetry 不可用时使用）
# ---------------------------------------------------------------------------


class _NoOpSpan:
    """当 OpenTelemetry 不可用时的空操作 span。"""

    def __enter__(self) -> _NoOpSpan:
        return self

    def __exit__(self, *args: Any) -> None:
        pass

    def set_attribute(self, key: str, value: Any) -> None:
        pass

    def record_exception(self, exception: Exception) -> None:
        pass

    def set_status(self, status: Any) -> None:
        pass

    @property
    def context(self) -> None:
        return None


class _NoOpTracer:
    """当 OpenTelemetry 不可用时的空操作 tracer。"""

    def start_as_current_span(
        self, name: str, attributes: dict[str, Any] | None = None
    ) -> _NoOpSpan:
        return _NoOpSpan()

    def start_span(
        self, name: str, attributes: dict[str, Any] | None = None
    ) -> _NoOpSpan:
        return _NoOpSpan()


# ---------------------------------------------------------------------------
# 公共 API
# ---------------------------------------------------------------------------


def setup_telemetry(
    enabled: bool = False,
    service_name: str = "codepilot-cli",
    otlp_endpoint: str | None = None,
) -> None:
    """初始化 OpenTelemetry 追踪。

    当 enabled=False 时创建 no-op tracer，不产生任何开销。
    当 enabled=True 时根据是否提供 otlp_endpoint 选择导出器：
    - 有 endpoint → BatchSpanProcessor + OTLPSpanExporter（生产环境）
    - 无 endpoint → ConsoleSpanExporter（开发调试）

    Args:
        enabled: 是否启用追踪。
        service_name: 服务名称，用于 Resource 标识。
        otlp_endpoint: OTLP gRPC endpoint 地址。
    """
    global _tracer, _provider

    if not enabled:
        _tracer = _NoOpTracer()
        logger.debug("遥测已禁用，使用 no-op tracer")
        return

    if not _OTEL_AVAILABLE:
        _tracer = _NoOpTracer()
        logger.warning(
            "遥测已启用但 opentelemetry 包未安装，使用 no-op tracer。"
            "请运行 pip install codepilot-cli[otel]"
        )
        return

    # 构造 Resource（服务标识）
    resource = Resource.create({"service.name": service_name})

    # 创建 TracerProvider
    provider = TracerProvider(resource=resource)

    # 选择导出器
    if otlp_endpoint and OTLPSpanExporter is not None:
        exporter: Any = OTLPSpanExporter(endpoint=otlp_endpoint, insecure=True)
        processor = BatchSpanProcessor(exporter)
        logger.info("遥测已启用，使用 OTLP 导出器", endpoint=otlp_endpoint)
    else:
        exporter = ConsoleSpanExporter()
        processor = BatchSpanProcessor(exporter)
        logger.info("遥测已启用，使用 Console 导出器（开发模式）")

    provider.add_span_processor(processor)

    # 设置全局默认 TracerProvider
    trace.set_tracer_provider(provider)
    _provider = provider
    _tracer = trace.get_tracer("codepilot")

    logger.info("OpenTelemetry 初始化完成", service_name=service_name)


def get_tracer(name: str = "codepilot") -> Any:
    """获取全局 tracer 实例。

    当 OpenTelemetry 不可用或未初始化时返回 no-op tracer，
    确保调用方代码无需条件判断即可安全使用。

    Args:
        name: tracer 名称，用于标识产生 span 的组件。

    Returns:
        真实 tracer 或 no-op tracer。
    """
    global _tracer
    if _tracer is not None:
        return _tracer

    if _OTEL_AVAILABLE:
        try:
            return trace.get_tracer(name)
        except Exception:
            pass

    return _NoOpTracer()


def shutdown_telemetry() -> None:
    """优雅关闭遥测，刷新待导出的 span。

    应在应用退出时调用，确保所有缓冲的 span 被正确导出。
    """
    global _provider, _tracer

    if _provider is not None and _OTEL_AVAILABLE:
        try:
            _provider.shutdown()
            logger.info("OpenTelemetry 已优雅关闭")
        except Exception as e:
            logger.warning("OpenTelemetry 关闭异常", error=str(e))
    else:
        logger.debug("遥测未启用，无需关闭")

    _provider = None
    _tracer = None


def trace_span(name: str | None = None, **attributes: Any) -> Callable[..., Any]:
    """为异步函数添加追踪 span 的便利装饰器。

    自动创建 span、记录异常、设置状态，并将 trace_id 注入
    structlog contextvars，实现日志与追踪的关联。

    用法::

        @trace_span("my_operation", key="value")
        async def my_async_func():
            ...

    Args:
        name: span 名称，默认使用被装饰函数的限定名。
        **attributes: 附加到 span 的属性键值对。

    Returns:
        装饰器函数。
    """

    def decorator(func: Callable[..., Any]) -> Callable[..., Any]:
        span_name = name or f"{func.__module__}.{func.__qualname__}"

        @functools.wraps(func)
        async def wrapper(*args: Any, **kwargs: Any) -> Any:
            tracer = get_tracer("codepilot")
            with tracer.start_as_current_span(span_name, attributes=attributes) as span:
                # 将 trace_id 注入 structlog contextvars，实现日志与追踪关联
                # 企业理由：trace_id 是日志平台（ELK/Datadog）串联日志与追踪的纽带
                _inject_trace_id(span)
                try:
                    return await func(*args, **kwargs)
                except Exception as exc:
                    span.record_exception(exc)
                    if _OTEL_AVAILABLE:
                        try:
                            from opentelemetry.trace import Status, StatusCode

                            span.set_status(Status(StatusCode.ERROR, str(exc)))
                        except Exception:
                            pass
                    raise

        return wrapper

    return decorator


# ---------------------------------------------------------------------------
# 内部辅助
# ---------------------------------------------------------------------------


def _inject_trace_id(span: Any) -> None:
    """将当前 span 的 trace_id 注入 structlog contextvars。

    企业理由：trace_id 是分布式追踪的核心标识，注入日志上下文后，
    可在 ELK/Datadog 中通过 trace_id 串联同一请求的所有日志与 span，
    实现从日志跳转到追踪视图的一键定位。
    """
    if not _OTEL_AVAILABLE:
        return

    try:
        from opentelemetry import trace as otel_trace

        span_context = otel_trace.get_current_span().get_span_context()
        if span_context.is_valid:
            trace_id = format(span_context.trace_id, "032x")
            structlog.contextvars.bind_contextvars(trace_id=trace_id)
    except Exception:
        # 注入失败不应影响业务逻辑
        pass
