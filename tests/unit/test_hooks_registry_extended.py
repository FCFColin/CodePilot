"""hooks/registry 扩展测试 - 覆盖遗漏的边界路径。"""

from __future__ import annotations

from typing import Any

import pytest

from codepilot.hooks import BaseHook, HookEvent, HookRegistry, HookResult


class _RaisingHook(BaseHook):
    def name(self) -> str:
        return "raising_hook"

    async def on_event(self, event: HookEvent, context: dict[str, Any]) -> HookResult:
        raise RuntimeError("unexpected error")


class TestHookRegistryEdgeCases:
    """HookRegistry 边界情况测试。"""

    async def test_trigger_tool_after_exception_isolated(self) -> None:
        """trigger_tool_after 中单个钩子抛异常时记录并跳过。"""
        call_log: list[str] = []

        class _NormalHook(BaseHook):
            def name(self) -> str:
                return "normal"

            async def on_event(
                self, event: HookEvent, context: dict[str, Any]
            ) -> HookResult:
                call_log.append("normal")
                return HookResult(
                    success=True, output="", should_retry=False, retry_message=None
                )

        registry = HookRegistry()
        registry.register(_RaisingHook())
        registry.register(_NormalHook())

        result = await registry.trigger_tool_after("write_file", "/tmp/x.py", "ok")
        assert result is None
        assert call_log == ["normal"]

    async def test_trigger_tool_after_first_retry_wins(self) -> None:
        """trigger_tool_after 第一个 should_retry=True 即返回。"""
        call_log: list[str] = []

        class _RetryHook(BaseHook):
            def __init__(self, name_str: str, retry: bool = False):
                self._name = name_str
                self._retry = retry

            def name(self) -> str:
                return self._name

            async def on_event(
                self, event: HookEvent, context: dict[str, Any]
            ) -> HookResult:
                call_log.append(self._name)
                return HookResult(
                    success=True,
                    output="",
                    should_retry=self._retry,
                    retry_message=f"{self._name} retry" if self._retry else None,
                )

        registry = HookRegistry()
        registry.register(_RetryHook("hook1", retry=True))
        registry.register(_RetryHook("hook2", retry=True))

        result = await registry.trigger_tool_after("write_file", "/tmp/x.py", "ok")
        assert result is not None
        assert result["should_retry"] is True
        assert result["retry_message"] == "hook1 retry"
        assert call_log == ["hook1"]

    async def test_trigger_empty_registry(self) -> None:
        """空注册表 trigger 返回空列表。"""
        registry = HookRegistry()
        results = await registry.trigger(HookEvent.TOOL_CALL_AFTER, {})
        assert results == []

    async def test_trigger_tool_after_empty_registry(self) -> None:
        """空注册表 trigger_tool_after 返回 None。"""
        registry = HookRegistry()
        result = await registry.trigger_tool_after("write_file", "/tmp/x.py", "ok")
        assert result is None

    async def test_register_then_trigger_multiple_events(self) -> None:
        """注册一个钩子后多次触发不同事件。"""
        class _MultiHook(BaseHook):
            def name(self) -> str:
                return "multi"

            async def on_event(
                self, event: HookEvent, context: dict[str, Any]
            ) -> HookResult:
                return HookResult(
                    success=True,
                    output=event.value,
                    should_retry=False,
                    retry_message=None,
                )

        hook = _MultiHook()
        registry = HookRegistry()
        registry.register(hook)

        for event in HookEvent:
            results = await registry.trigger(event, {})
            assert len(results) == 1
            assert results[0]["output"] == event.value