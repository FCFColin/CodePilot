"""resilience 模块单元测试。

覆盖：make_circuit_breaker 工厂函数、CircuitBreakerError 导入。
"""

from __future__ import annotations

from aiobreaker import CircuitBreaker

from codepilot.resilience import CircuitBreakerError, make_circuit_breaker


class TestMakeCircuitBreaker:
    """熔断器工厂。"""

    def test_default_parameters(self) -> None:
        cb = make_circuit_breaker("test-service")
        assert isinstance(cb, CircuitBreaker)

    def test_custom_fail_max(self) -> None:
        cb = make_circuit_breaker("test", fail_max=3, reset_timeout=30.0)
        assert isinstance(cb, CircuitBreaker)

    def test_circuit_breaker_error_importable(self) -> None:
        assert CircuitBreakerError is not None