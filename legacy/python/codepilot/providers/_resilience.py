from __future__ import annotations

from datetime import timedelta

from aiobreaker import CircuitBreaker

try:
    from aiobreaker import CircuitBreakerError
except ImportError:
    from aiobreaker.state import CircuitBreakerError


def make_circuit_breaker(
    name: str,
    fail_max: int = 5,
    reset_timeout: float = 60.0,
) -> CircuitBreaker:
    return CircuitBreaker(
        fail_max=fail_max,
        timeout_duration=timedelta(seconds=reset_timeout),
        name=name,
    )


__all__ = ["make_circuit_breaker", "CircuitBreakerError"]
