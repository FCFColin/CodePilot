"""Telemetry 基础设施：OpenTelemetry 集成。

提供 TracerProvider / MeterProvider 的惰性初始化，通过环境变量控制：

- ``OTEL_EXPORTER_OTLP_ENDPOINT``: OTLP 端点（默认不启用）
- ``CODEPILOT_TELEMETRY_ENABLED``: 强制启用/禁用（默认自动检测）

未安装 ``opentelemetry-api`` 时所有操作静默降级为 no-op。
"""

from __future__ import annotations

import os

import structlog

logger = structlog.get_logger(__name__)

# 全局引用（惰性初始化）
_tracer_provider = None
_meter_provider = None
_tracer = None
_meter = None
_enabled = False


def _is_enabled() -> bool:
    """检查 telemetry 是否应启用。"""
    env_val = os.environ.get("CODEPILOT_TELEMETRY_ENABLED", "").strip().lower()
    if env_val in ("1", "true", "yes"):
        return True
    if env_val in ("0", "false", "no"):
        return False
    # 自动检测：OTLP 端点已配置时启用
    return bool(os.environ.get("OTEL_EXPORTER_OTLP_ENDPOINT", "").strip())


def _init_telemetry() -> None:
    """惰性初始化 OpenTelemetry（仅首次调用生效）。"""
    global _tracer_provider, _meter_provider, _tracer, _meter, _enabled

    if _tracer_provider is not None:
        return

    if not _is_enabled():
        logger.debug("Telemetry disabled (set CODEPILOT_TELEMETRY_ENABLED=1 to enable)")
        _tracer_provider = None
        _meter_provider = None
        return

    try:
        from opentelemetry import trace
        from opentelemetry.exporter.otlp.proto.http.trace_exporter import (
            OTLPSpanExporter,
        )
        from opentelemetry.sdk.resources import Resource
        from opentelemetry.sdk.trace import TracerProvider
        from opentelemetry.sdk.trace.export import BatchSpanProcessor

        resource = Resource.create({"service.name": "codepilot-cli"})

        _tracer_provider = TracerProvider(resource=resource)
        _tracer_provider.add_span_processor(
            BatchSpanProcessor(OTLPSpanExporter())
        )
        trace.set_tracer_provider(_tracer_provider)
        _tracer = trace.get_tracer("codepilot-cli")

        try:
            from opentelemetry import metrics
            from opentelemetry.exporter.otlp.proto.http.metric_exporter import (
                OTLPMetricExporter,
            )
            from opentelemetry.sdk.metrics import MeterProvider
            from opentelemetry.sdk.metrics.export import PeriodicExportingMetricReader

            reader = PeriodicExportingMetricReader(OTLPMetricExporter())
            _meter_provider = MeterProvider(resource=resource, metric_readers=[reader])
            metrics.set_meter_provider(_meter_provider)
            _meter = metrics.get_meter("codepilot-cli")
        except ImportError:
            logger.debug("opentelemetry-sdk 指标模块未安装，跳过 metrics")
            _meter = None

        _enabled = True
        logger.info("OpenTelemetry 已初始化", endpoint=os.environ.get("OTEL_EXPORTER_OTLP_ENDPOINT", "(default)"))

    except ImportError:
        logger.debug("OpenTelemetry 未安装（pip install codepilot-cli[telemetry]）")


def get_tracer():
    """获取全局 tracer（惰性初始化）。"""
    _init_telemetry()
    return _tracer


def get_meter():
    """获取全局 meter（惰性初始化）。"""
    _init_telemetry()
    return _meter


def is_enabled() -> bool:
    """返回 telemetry 是否已启用。"""
    _init_telemetry()
    return _enabled


__all__ = [
    "get_tracer",
    "get_meter",
    "is_enabled",
    "_init_telemetry",
]
