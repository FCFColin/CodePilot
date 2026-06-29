"""Provider 弹性容错集成测试。

验证基于 aiobreaker 的熔断器工厂在连续失败、快速失败、恢复等场景的行为。
使用 mock 异步函数模拟下游服务故障。
"""

from __future__ import annotations

import asyncio
from typing import Any

import pytest

from codepilot.resilience import CircuitBreakerError, make_circuit_breaker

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
    """aiobreaker 熔断器行为集成测试。"""

    async def test_opens_after_consecutive_failures(self) -> None:
        """连续失败达到 fail_max 阈值后熔断器快速失败。

        aiobreaker 语义：未达阈值的失败透传原始异常；达到阈值的那次失败
        触发熔断并抛出 CircuitBreakerError。
        """
        cb = make_circuit_breaker("test-provider", fail_max=3, reset_timeout=60.0)

        # 前 2 次失败：透传原始 ValueError（计数未达阈值）
        for _ in range(2):
            with pytest.raises(ValueError, match="downstream failure"):
                await cb.call_async(_always_fail)

        # 第 3 次失败达到阈值：熔断并抛出 CircuitBreakerError
        with pytest.raises(CircuitBreakerError):
            await cb.call_async(_always_fail)

        # 熔断后：后续调用快速失败，不再执行下游
        with pytest.raises(CircuitBreakerError):
            await cb.call_async(_always_succeed)

    async def test_open_state_rejects_fast(self) -> None:
        """阈值为 1 时首次失败即熔断，后续调用被快速拒绝。"""
        cb = make_circuit_breaker("test-provider-2", fail_max=1, reset_timeout=60.0)

        # 首次失败即达阈值，抛出 CircuitBreakerError
        with pytest.raises(CircuitBreakerError):
            await cb.call_async(_always_fail)

        # 已熔断：即便传入会成功的函数也被快速拒绝
        with pytest.raises(CircuitBreakerError):
            await cb.call_async(_always_succeed)

    async def test_recovery_after_timeout(self) -> None:
        """熔断后经过 reset_timeout，恢复期成功调用使电路重新闭合。"""
        cb = make_circuit_breaker("test-provider-3", fail_max=1, reset_timeout=0.1)

        with pytest.raises(CircuitBreakerError):
            await cb.call_async(_always_fail)

        # 等待 reset_timeout 过期后进入半开，成功调用恢复
        await asyncio.sleep(0.15)
        result = await cb.call_async(_always_succeed)
        assert result == "ok"

        # 恢复后正常调用不再被拒绝
        assert await cb.call_async(_always_succeed) == "ok"

    async def test_success_keeps_circuit_closed(self) -> None:
        """成功调用不会触发熔断。"""
        cb = make_circuit_breaker("test-provider-4", fail_max=2, reset_timeout=60.0)
        for _ in range(5):
            assert await cb.call_async(_always_succeed) == "ok"

    async def test_different_breakers_isolated(self) -> None:
        """不同名称的熔断器相互隔离。"""
        cb_a = make_circuit_breaker("provider-a", fail_max=1, reset_timeout=60.0)
        cb_b = make_circuit_breaker("provider-b", fail_max=1, reset_timeout=60.0)

        # a 首次失败即熔断
        with pytest.raises(CircuitBreakerError):
            await cb_a.call_async(_always_fail)
        with pytest.raises(CircuitBreakerError):
            await cb_a.call_async(_always_succeed)
        # b 不受影响
        assert await cb_b.call_async(_always_succeed) == "ok"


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
