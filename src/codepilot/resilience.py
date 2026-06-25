"""熔断器与弹性容错模式。

企业级系统中，下游服务不可用时若持续发起请求，会导致调用方线程池/连接池耗尽，
进而引发级联故障（雪崩效应）。熔断器模式通过快速失败（fail-fast）机制，
在检测到连续失败后切断请求通路，等待恢复窗口后再试探性放行，有效防止雪崩扩散。

核心组件：
- CircuitBreakerWrapper：轻量级熔断器，三态机（CLOSED→OPEN→HALF_OPEN）
- CircuitBreakerRegistry：按 provider 名称管理熔断器实例
"""

from __future__ import annotations

import time
from collections.abc import Awaitable, Callable
from enum import StrEnum
from typing import Any

import structlog

from codepilot.audit import audit_logger

logger = structlog.get_logger(__name__)


# ============================================================================
# 熔断器状态枚举
# ============================================================================


class CircuitState(StrEnum):
    """熔断器状态。

    CLOSED：正常通路，请求正常放行。
    OPEN：熔断状态，请求被快速拒绝，不调用下游。
    HALF_OPEN：半开状态，允许一个试探请求通过以检测下游是否恢复。
    """

    CLOSED = "CLOSED"
    OPEN = "OPEN"
    HALF_OPEN = "HALF_OPEN"


# ============================================================================
# 熔断器实现
# ============================================================================


class CircuitBreakerWrapper:
    """轻量级熔断器包装器。

    三态机实现：
    - CLOSED（正常）：请求正常放行，连续失败计数递增，达到 fail_max 后转为 OPEN
    - OPEN（熔断）：请求被快速拒绝（抛出 CircuitOpenError），等待 reset_timeout
      后转为 HALF_OPEN
    - HALF_OPEN（半开）：允许一个试探请求通过，成功则转 CLOSED，失败则转 OPEN

    企业级意义：当下游服务持续不可用时，熔断器阻止无意义的重试，
    避免调用方资源耗尽，防止级联故障（雪崩效应）扩散至整个系统。

    Args:
        name: 熔断器名称（通常为 provider 标识），用于日志和审计。
        fail_max: 连续失败次数阈值，达到后熔断（默认 5）。
        reset_timeout: 熔断后等待恢复的秒数（默认 60）。
    """

    def __init__(
        self,
        name: str,
        fail_max: int = 5,
        reset_timeout: float = 60.0,
    ) -> None:
        self.name = name
        self.fail_max = fail_max
        self.reset_timeout = reset_timeout
        self._state = CircuitState.CLOSED
        self._failure_count = 0
        self._last_failure_time: float = 0.0
        self._trial_in_progress: bool = False

    @property
    def state(self) -> CircuitState:
        """当前熔断器状态（自动检查是否应从 OPEN 转为 HALF_OPEN）。"""
        if (
            self._state == CircuitState.OPEN
            and time.monotonic() - self._last_failure_time >= self.reset_timeout
        ):
            self._transition(CircuitState.HALF_OPEN)
        return self._state

    async def call(
        self,
        func: Callable[..., Awaitable[Any]],
        *args: Any,
        **kwargs: Any,
    ) -> Any:
        """通过熔断器调用异步函数。

        根据当前熔断器状态决定是否放行请求：
        - CLOSED：放行，成功则重置失败计数，失败则递增
        - OPEN：快速失败，抛出 CircuitOpenError
        - HALF_OPEN：放行一个试探请求，成功则关闭熔断器，失败则重新打开

        Args:
            func: 异步可调用对象。
            *args: 位置参数。
            **kwargs: 关键字参数。

        Returns:
            func 的返回值。

        Raises:
            CircuitOpenError: 熔断器处于 OPEN 状态时抛出。
        """
        current_state = self.state

        if current_state == CircuitState.OPEN:
            raise CircuitOpenError(f"熔断器 [{self.name}] 处于 OPEN 状态，拒绝请求")

        if current_state == CircuitState.HALF_OPEN:
            if self._trial_in_progress:
                raise CircuitOpenError(
                    f"熔断器 [{self.name}] 处于 HALF_OPEN 状态，"
                    "试探请求进行中，拒绝并发请求"
                )
            self._trial_in_progress = True
            try:
                result = await func(*args, **kwargs)
            except Exception:
                self._on_failure()
                raise
            else:
                self._on_success()
                return result
            finally:
                self._trial_in_progress = False

        try:
            result = await func(*args, **kwargs)
        except Exception:
            self._on_failure()
            raise
        else:
            self._on_success()
            return result

    def _on_success(self) -> None:
        """请求成功回调：重置失败计数，状态转为 CLOSED。"""
        if self._state == CircuitState.HALF_OPEN:
            self._transition(CircuitState.CLOSED)
        self._failure_count = 0

    def _on_failure(self) -> None:
        """请求失败回调：递增失败计数，达到阈值则熔断。"""
        self._failure_count += 1
        self._last_failure_time = time.monotonic()

        if self._state == CircuitState.HALF_OPEN:
            # 试探请求失败，重新打开熔断器
            self._transition(CircuitState.OPEN)
        elif self._failure_count >= self.fail_max:
            self._transition(CircuitState.OPEN)

    def _transition(self, new_state: CircuitState) -> None:
        """状态转换：记录日志并审计。"""
        old_state = self._state
        self._state = new_state

        logger.critical(
            "熔断器状态变更",
            name=self.name,
            old_state=old_state.value,
            new_state=new_state.value,
            failure_count=self._failure_count,
        )

        audit_logger.log_circuit_breaker_change(
            old_state=old_state.value,
            new_state=new_state.value,
            name=self.name,
            failure_count=self._failure_count,
        )


class CircuitOpenError(Exception):
    """熔断器处于 OPEN 状态时抛出的异常。"""


# ============================================================================
# 熔断器注册表
# ============================================================================


class CircuitBreakerRegistry:
    """熔断器注册表，按 provider 名称管理熔断器实例。

    每个 provider 拥有独立的熔断器，避免一个 provider 故障影响其他 provider 的请求通路。
    """

    def __init__(self) -> None:
        self._breakers: dict[str, CircuitBreakerWrapper] = {}

    def get(
        self,
        name: str,
        fail_max: int = 5,
        reset_timeout: float = 60.0,
    ) -> CircuitBreakerWrapper:
        """获取或创建指定名称的熔断器。

        若名称对应的熔断器不存在则自动创建，后续调用返回同一实例。

        Args:
            name: 熔断器名称（通常为 provider 标识）。
            fail_max: 连续失败次数阈值。
            reset_timeout: 熔断恢复等待秒数。

        Returns:
            对应名称的 CircuitBreakerWrapper 实例。
        """
        if name not in self._breakers:
            self._breakers[name] = CircuitBreakerWrapper(
                name=name,
                fail_max=fail_max,
                reset_timeout=reset_timeout,
            )
        return self._breakers[name]

    def all_states(self) -> dict[str, CircuitState]:
        """返回所有熔断器的当前状态快照。"""
        return {name: cb.state for name, cb in self._breakers.items()}


# 模块级全局注册表单例
circuit_breaker_registry = CircuitBreakerRegistry()


__all__ = [
    "CircuitBreakerWrapper",
    "CircuitBreakerRegistry",
    "CircuitOpenError",
    "CircuitState",
    "circuit_breaker_registry",
]
