"""Provider 弹性容错集成测试。

验证熔断器（CircuitBreakerWrapper）在连续失败、超时等场景下的行为。
使用 mock 异步函数模拟下游服务故障。
"""

from __future__ import annotations

import asyncio
from typing import Any

import pytest

from codepilot.resilience import (
    CircuitBreakerRegistry,
    CircuitBreakerWrapper,
    CircuitOpenError,
    CircuitState,
)

# ============================================================================
# 辅助函数
# ============================================================================


async def _always_fail() -> Any:
    """始终抛出 ValueError 的异步函数。"""
    raise ValueError("downstream failure")


async def _always_succeed() -> str:
    """始终成功的异步函数。"""
    return "ok"


async def _slow_operation() -> str:
    """耗时 10 秒的异步函数，用于超时测试。"""
    await asyncio.sleep(10)
    return "done"


# ============================================================================
# 熔断器集成测试
# ============================================================================


@pytest.mark.integration
class TestCircuitBreaker:
    """熔断器三态机集成测试。"""

    async def test_opens_after_consecutive_failures(self) -> None:
        """连续失败达到 fail_max 阈值后熔断器转为 OPEN。"""
        cb = CircuitBreakerWrapper(name="test-provider", fail_max=3, reset_timeout=60.0)

        # 前 2 次失败：仍处于 CLOSED
        for _ in range(2):
            with pytest.raises(ValueError, match="downstream failure"):
                await cb.call(_always_fail)
        assert cb.state == CircuitState.CLOSED

        # 第 3 次失败触发熔断
        with pytest.raises(ValueError, match="downstream failure"):
            await cb.call(_always_fail)
        assert cb.state == CircuitState.OPEN

    async def test_open_state_rejects_fast(self) -> None:
        """OPEN 状态下调用直接抛出 CircuitOpenError，不调用下游。"""
        cb = CircuitBreakerWrapper(name="test-provider", fail_max=1, reset_timeout=60.0)

        # 1 次失败即熔断
        with pytest.raises(ValueError):
            await cb.call(_always_fail)
        assert cb.state == CircuitState.OPEN

        # OPEN 状态下快速失败
        with pytest.raises(CircuitOpenError, match="OPEN"):
            await cb.call(_always_succeed)

    async def test_half_open_recovery_on_success(self) -> None:
        """熔断后经过 reset_timeout 进入 HALF_OPEN，成功后恢复 CLOSED。"""
        cb = CircuitBreakerWrapper(name="test-provider", fail_max=2, reset_timeout=0.1)

        # 触发熔断
        for _ in range(2):
            with pytest.raises(ValueError):
                await cb.call(_always_fail)
        assert cb.state == CircuitState.OPEN

        # 等待 reset_timeout 过期
        await asyncio.sleep(0.15)

        # state 属性自动转为 HALF_OPEN，成功调用后恢复 CLOSED
        result = await cb.call(_always_succeed)
        assert result == "ok"
        assert cb.state == CircuitState.CLOSED

    async def test_half_open_failure_reopens(self) -> None:
        """HALF_OPEN 状态下试探请求失败，重新转为 OPEN。"""
        cb = CircuitBreakerWrapper(name="test-provider", fail_max=1, reset_timeout=0.1)

        # 触发熔断
        with pytest.raises(ValueError):
            await cb.call(_always_fail)
        assert cb.state == CircuitState.OPEN

        # 等待 reset_timeout
        await asyncio.sleep(0.15)

        # HALF_OPEN 状态下失败，重新打开
        with pytest.raises(ValueError):
            await cb.call(_always_fail)
        assert cb.state == CircuitState.OPEN

    async def test_success_resets_failure_count(self) -> None:
        """成功调用重置失败计数，避免累积失败导致误熔断。"""
        cb = CircuitBreakerWrapper(name="test-provider", fail_max=3, reset_timeout=60.0)

        # 2 次失败
        for _ in range(2):
            with pytest.raises(ValueError):
                await cb.call(_always_fail)
        assert cb._failure_count == 2

        # 成功调用重置计数
        await cb.call(_always_succeed)
        assert cb._failure_count == 0
        assert cb.state == CircuitState.CLOSED

        # 再 2 次失败不应熔断（计数已重置）
        for _ in range(2):
            with pytest.raises(ValueError):
                await cb.call(_always_fail)
        assert cb.state == CircuitState.CLOSED


@pytest.mark.integration
class TestCircuitBreakerRegistry:
    """熔断器注册表集成测试。"""

    async def test_registry_returns_same_instance(self) -> None:
        """同一名称返回同一熔断器实例。"""
        registry = CircuitBreakerRegistry()
        cb1 = registry.get("provider-a")
        cb2 = registry.get("provider-a")
        assert cb1 is cb2

    async def test_registry_different_names_isolated(self) -> None:
        """不同名称的熔断器相互隔离。"""
        registry = CircuitBreakerRegistry()
        cb_a = registry.get("provider-a", fail_max=1, reset_timeout=60.0)
        cb_b = registry.get("provider-b", fail_max=1, reset_timeout=60.0)

        # provider-a 熔断不影响 provider-b
        with pytest.raises(ValueError):
            await cb_a.call(_always_fail)
        assert cb_a.state == CircuitState.OPEN
        assert cb_b.state == CircuitState.CLOSED

        states = registry.all_states()
        assert states["provider-a"] == CircuitState.OPEN
        assert states["provider-b"] == CircuitState.CLOSED


# ============================================================================
# 超时处理集成测试
# ============================================================================


@pytest.mark.integration
class TestTimeoutHandling:
    """超时处理集成测试。"""

    async def test_async_timeout_raises_timeout_error(self) -> None:
        """asyncio.wait_for 超时后抛出 TimeoutError。"""
        with pytest.raises(asyncio.TimeoutError):
            await asyncio.wait_for(_slow_operation(), timeout=0.05)

    async def test_timeout_does_not_affect_fast_operations(self) -> None:
        """快速操作不受超时影响。"""
        result = await asyncio.wait_for(_always_succeed(), timeout=5.0)
        assert result == "ok"
