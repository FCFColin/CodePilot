"""熔断器工厂。

基于成熟的 aiobreaker（pybreaker 的 asyncio 原生分支）提供熔断能力，
不再自研三态机。熔断器在下游（LLM provider / MCP 服务器）连续失败后快速失败，
避免无意义的重试堆积阻塞本地 CLI 主循环。
"""

from __future__ import annotations

from datetime import timedelta

from aiobreaker import CircuitBreaker

try:  # 兼容不同 aiobreaker 版本的异常导出路径
    from aiobreaker import CircuitBreakerError
except ImportError:  # pragma: no cover
    from aiobreaker.state import CircuitBreakerError

from codepilot_foundation.protocols._resilience import CircuitBreakerProtocol


def make_circuit_breaker(
    name: str,
    fail_max: int = 5,
    reset_timeout: float = 60.0,
) -> CircuitBreaker:
    """创建一个 aiobreaker 熔断器实例。

    Args:
        name: 熔断器名称（通常为 provider / MCP server 标识）。
        fail_max: 连续失败阈值，达到后熔断。
        reset_timeout: 熔断后等待恢复的秒数。

    Returns:
        配置好的 CircuitBreaker，使用 ``await breaker.call_async(fn, ...)`` 调用。
    """
    return CircuitBreaker(
        fail_max=fail_max,
        timeout_duration=timedelta(seconds=reset_timeout),
        name=name,
    )


__all__ = ["make_circuit_breaker", "CircuitBreakerError", "CircuitBreakerProtocol"]
