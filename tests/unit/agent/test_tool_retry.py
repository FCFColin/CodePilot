import pytest
from unittest.mock import AsyncMock

from codepilot.agent.tool_retry import ToolRetryService
from codepilot_foundation.protocols._tool import ToolResult


@pytest.mark.asyncio
async def test_retry_success_first_try():
    service = ToolRetryService(max_retries=2)
    fn = AsyncMock(return_value=ToolResult.ok("success"))
    result = await service.execute_with_retry("test", fn)
    assert result.success
    assert result.data == "success"
    fn.assert_awaited_once()


@pytest.mark.asyncio
async def test_retry_success_on_third_try():
    service = ToolRetryService(max_retries=2, base_delay=0.01)
    call_count = 0

    async def flaky():
        nonlocal call_count
        call_count += 1
        if call_count < 3:
            return ToolResult.fail("temporary error")
        return ToolResult.ok("success")

    result = await service.execute_with_retry("test", flaky)
    assert result.success
    assert call_count == 3


@pytest.mark.asyncio
async def test_retry_eventually_fails():
    service = ToolRetryService(max_retries=2, base_delay=0.01)

    async def always_fails():
        return ToolResult.fail("persistent error")

    result = await service.execute_with_retry("test", always_fails)
    assert not result.success


@pytest.mark.asyncio
async def test_retry_exception_immediate_fail():
    service = ToolRetryService(max_retries=2, base_delay=0.01)

    async def raises():
        raise ValueError("unexpected")

    result = await service.execute_with_retry("test", raises)
    assert not result.success


@pytest.mark.asyncio
async def test_retry_zero_retries():
    service = ToolRetryService(max_retries=0, base_delay=0.01)

    async def fails():
        return ToolResult.fail("nope")

    result = await service.execute_with_retry("test", fails)
    assert not result.success
    assert "nope" in (result.error or "")
