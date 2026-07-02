"""HookRegistry 单元测试。

覆盖：register、trigger 多个 hook、trigger_tool_after 短路、hook 异常容错。
"""

from __future__ import annotations

from unittest.mock import AsyncMock

import pytest

from codepilot.hooks.registry import BaseHook, HookEvent, HookRegistry, HookResult


class _MockHook(BaseHook):
    def __init__(self, name: str, result: HookResult | None = None) -> None:
        self._name = name
        self._result = result or HookResult(success=True, output="", should_retry=False, retry_message=None)
        self._on_event_mock = AsyncMock(return_value=self._result)

    def name(self) -> str:
        return self._name

    async def on_event(self, event: HookEvent, context: dict) -> HookResult:
        return await self._on_event_mock(event, context)


class _RaisingHook(BaseHook):
    def name(self) -> str:
        return "raising"

    async def on_event(self, event: HookEvent, context: dict) -> HookResult:
        raise RuntimeError("hook error")


class TestHookRegistry:
    """HookRegistry 核心功能。"""

    async def test_register_and_trigger(self) -> None:
        registry = HookRegistry()
        hook = _MockHook("test")
        registry.register(hook)
        results = await registry.trigger(HookEvent.TOOL_CALL_AFTER, {})
        assert len(results) == 1
        assert results[0]["success"]

    async def test_trigger_multiple_hooks(self) -> None:
        registry = HookRegistry()
        h1 = _MockHook("h1")
        h2 = _MockHook("h2")
        registry.register(h1)
        registry.register(h2)
        results = await registry.trigger(HookEvent.TURN_END, {})
        assert len(results) == 2

    async def test_trigger_tool_after_short_circuits(self) -> None:
        registry = HookRegistry()
        h1 = _MockHook("h1", HookResult(success=True, output="", should_retry=True, retry_message="fix it"))
        h2 = _MockHook("h2")
        registry.register(h1)
        registry.register(h2)
        result = await registry.trigger_tool_after("write_file", "/f.py", "ok")
        assert result is not None
        assert result["should_retry"]
        h2._on_event_mock.assert_not_called()

    async def test_trigger_tool_after_no_retry(self) -> None:
        registry = HookRegistry()
        h1 = _MockHook("h1", HookResult(success=True, output="", should_retry=False, retry_message=None))
        registry.register(h1)
        result = await registry.trigger_tool_after("write_file", "/f.py", "ok")
        assert result is None

    async def test_hook_exception_skipped(self) -> None:
        registry = HookRegistry()
        registry.register(_RaisingHook())
        results = await registry.trigger(HookEvent.TOOL_CALL_AFTER, {})
        assert len(results) == 1
        assert not results[0]["success"]

    async def test_trigger_no_hooks(self) -> None:
        registry = HookRegistry()
        results = await registry.trigger(HookEvent.TOOL_CALL_AFTER, {})
        assert results == []

    async def test_trigger_tool_after_no_hooks(self) -> None:
        registry = HookRegistry()
        result = await registry.trigger_tool_after("write_file", "/f.py", "ok")
        assert result is None

    async def test_trigger_tool_after_hook_exception(self) -> None:
        registry = HookRegistry()
        registry.register(_RaisingHook())
        result = await registry.trigger_tool_after("write_file", "/f.py", "ok")
        assert result is None