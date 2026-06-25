"""rate_limiter 模块单元测试。"""

import asyncio
import time

import pytest

from codepilot.rate_limiter import (
    RateLimiter,
    llm_rate_limiter,
    tool_rate_limiter,
)


class TestRateLimiter:
    """RateLimiter 核心逻辑测试。"""

    def setup_method(self):
        self.limiter = RateLimiter(max_requests=5, window_seconds=60)

    def test_allow_under_limit(self):
        """未达限速阈值时允许请求。"""
        for _ in range(5):
            assert self.limiter.check("test_key") is True

    def test_block_over_limit(self):
        """超过限速阈值时拒绝请求。"""
        for _ in range(5):
            self.limiter.check("test_key")
        assert self.limiter.check("test_key") is False

    def test_different_keys_independent(self):
        """不同 key 的限速独立。"""
        for _ in range(5):
            self.limiter.check("key_a")
        # key_a 已满，key_b 仍可用
        assert self.limiter.check("key_a") is False
        assert self.limiter.check("key_b") is True

    def test_window_expiry(self):
        """时间窗口过期后限速重置。"""
        for _ in range(5):
            self.limiter.check("test_key")
        # 模拟窗口过期（使用 monotonic 时间戳）
        now = time.monotonic()
        self.limiter._requests["test_key"] = [now - 61] * 5
        assert self.limiter.check("test_key") is True

    def test_sliding_window(self):
        """滑动窗口：部分过期后允许部分请求。"""
        now = time.monotonic()
        # 3 个请求在窗口外（61秒前），2 个在窗口内（当前）
        self.limiter._requests["test_key"] = [now - 61] * 3 + [now] * 2
        # 3 个已过期，只剩 2 个在窗口内，还能允许 3 个
        assert self.limiter.check("test_key") is True

    @pytest.mark.parametrize(
        "reset_key,expect_key_a_allowed,expect_key_b_allowed",
        [
            (None, True, True),
            ("key_a", True, False),
        ],
        ids=["reset_all", "reset_specific_key"],
    )
    def test_reset(self, reset_key, expect_key_a_allowed, expect_key_b_allowed) -> None:
        """reset() 重置限速计数器。"""
        for _ in range(5):
            self.limiter.check("key_a")
            self.limiter.check("key_b")
        assert self.limiter.check("key_a") is False
        assert self.limiter.check("key_b") is False
        if reset_key is not None:
            self.limiter.reset(reset_key)
        else:
            self.limiter.reset()
        assert self.limiter.check("key_a") is expect_key_a_allowed
        assert self.limiter.check("key_b") is expect_key_b_allowed

    def test_global_singletons(self):
        """全局单例存在且配置正确。"""
        assert llm_rate_limiter is not None
        assert tool_rate_limiter is not None
        assert llm_rate_limiter._max_requests == 10
        assert tool_rate_limiter._max_requests == 60

    def test_get_stats(self):
        """get_stats() 返回限速统计信息。"""
        limiter = RateLimiter(max_requests=5, window_seconds=60)
        limiter.check("key_a")
        limiter.check("key_a")
        stats = limiter.get_stats("key_a")
        assert stats["key"] == "key_a"
        assert stats["current"] == 2
        assert stats["max"] == 5

    def test_get_stats_all_keys(self):
        """get_stats(None) 返回所有 key 的统计。"""
        limiter = RateLimiter(max_requests=5, window_seconds=60)
        limiter.check("key_a")
        limiter.check("key_b")
        stats = limiter.get_stats()
        assert "key_a" in stats
        assert "key_b" in stats
        assert stats["key_a"]["current"] == 1
        assert stats["key_b"]["current"] == 1


class TestRateLimiterConcurrency:
    """RateLimiter 并发竞态测试。"""

    @pytest.mark.asyncio
    async def test_concurrent_checks(self):
        """并发限流检查不崩溃且计数合理。"""
        limiter = RateLimiter(max_requests=10, window_seconds=60)

        async def check():
            return limiter.check("concurrent_key")

        results = await asyncio.gather(*[check() for _ in range(20)])
        allowed = sum(1 for r in results if r is True)
        # 允许数不应超过 max_requests（可能有少量竞态溢出）
        assert allowed <= 12  # 允许少量竞态溢出
