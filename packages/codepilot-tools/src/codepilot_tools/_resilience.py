from __future__ import annotations

import asyncio
from datetime import datetime, timedelta
from typing import Any

from aiobreaker import CircuitBreaker

try:
    from aiobreaker import CircuitBreakerError
except ImportError:
    from aiobreaker.state import CircuitBreakerError

from aiobreaker.state import CircuitBreakerState


class AsyncCircuitBreaker:
    """Wraps aiobreaker CircuitBreaker as an async context manager."""

    def __init__(self, breaker: CircuitBreaker) -> None:
        self._breaker = breaker

    async def __aenter__(self) -> CircuitBreaker:
        state = self._breaker.current_state
        if state == CircuitBreakerState.OPEN:
            opened_at = self._breaker._state_storage.opened_at
            timeout = self._breaker.timeout_duration
            if opened_at is not None and datetime.utcnow() < opened_at + timeout:
                raise CircuitBreakerError(
                    "Timeout not elapsed yet, circuit breaker still open",
                    self._breaker.opens_at,
                )
            self._breaker.half_open()
        return self._breaker

    async def __aexit__(
        self,
        exc_type: type[BaseException] | None,
        exc_val: BaseException | None,
        exc_tb: Any,
    ) -> bool:
        if exc_type is None:
            try:
                self._breaker.state.on_success()
            except Exception:
                pass
        elif exc_type is not asyncio.CancelledError and exc_val is not None:
            if self._breaker.is_system_error(exc_val):
                self._breaker._inc_counter()
                for listener in self._breaker.listeners:
                    listener.failure(self._breaker, exc_val)
                try:
                    self._breaker.state.on_failure(exc_val)
                except CircuitBreakerError:
                    pass
        return False


def make_circuit_breaker(
    name: str,
    fail_max: int = 5,
    reset_timeout: float = 60.0,
) -> AsyncCircuitBreaker:
    return AsyncCircuitBreaker(
        CircuitBreaker(
            fail_max=fail_max,
            timeout_duration=timedelta(seconds=reset_timeout),
            name=name,
        )
    )


__all__ = ["AsyncCircuitBreaker", "CircuitBreakerError", "make_circuit_breaker"]
