"""Span 包装工具。提供装饰器和上下文管理器包装函数。"""

from __future__ import annotations

import contextlib
from typing import Any

from codepilot.telemetry import get_tracer


def trace(name: str, **attributes: Any):
    """装饰器或上下文管理器：在 OpenTelemetry span 中执行函数。

    用法:
        @trace("my_span")
        async def my_func(): ...

        async with trace("my_span"): ...
    """
    tracer = get_tracer()
    if tracer is None:
        return contextlib.nullcontext()
    return tracer.start_as_current_span(name, attributes=attributes)


def set_span_attribute(key: str, value: Any) -> None:
    """给当前 span 设置属性（无操作如果 OTel 未启用）。"""
    try:
        from opentelemetry import trace
        span = trace.get_current_span()
        if span is not None and span.is_recording():
            span.set_attribute(key, str(value))
    except ImportError:
        pass


def record_exception(exc: Exception) -> None:
    """记录当前 span 的异常。"""
    try:
        from opentelemetry import trace
        span = trace.get_current_span()
        if span is not None and span.is_recording():
            span.record_exception(exc)
    except ImportError:
        pass
