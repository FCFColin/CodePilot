"""工具执行指标记录器。"""

from __future__ import annotations

try:
    from codepilot.telemetry.metrics import metrics
except ImportError:
    metrics = None


class ToolMetricsRecorder:
    """记录工具执行相关指标，metrics 不可用时静默降级。"""

    @staticmethod
    def record_llm_call(input_tokens: int, output_tokens: int, latency_ms: float) -> None:
        if metrics is not None:
            metrics.record_llm_call(
                input_tokens=input_tokens,
                output_tokens=output_tokens,
                latency_ms=latency_ms,
            )

    @staticmethod
    def record_tool_call(name: str, duration_ms: int, error: bool) -> None:
        if metrics is not None:
            metrics.record_tool_call(name, duration_ms=duration_ms, error=error)

    @staticmethod
    def record_security_block(block_type: str) -> None:
        if metrics is not None:
            metrics.record_security_block(block_type)
