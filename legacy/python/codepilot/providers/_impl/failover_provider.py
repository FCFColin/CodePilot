"""Provider failover wrapper - auto-switches between providers on failure."""
from __future__ import annotations

import time
from collections.abc import AsyncIterator
from typing import Any

import structlog
from codepilot_foundation.protocols._provider import ProviderProtocol

logger = structlog.get_logger(__name__)


class ProviderFailoverError(Exception):
    """All providers in the failover group have failed."""


class FailoverProvider:
    """Wraps multiple providers with automatic failover."""

    def __init__(self, providers: list[ProviderProtocol], health_check_interval: float = 60.0):
        if not providers:
            raise ValueError("至少需要一个 provider")
        self._providers = providers
        self._current_index = 0
        self._health: list[bool] = [True] * len(providers)
        self._last_failure: list[float] = [0.0] * len(providers)
        self._health_check_interval = health_check_interval

    @property
    def api_version(self) -> str:
        return self._providers[self._current_index].api_version

    def _get_healthy_providers(self) -> list[tuple[int, ProviderProtocol]]:
        now = time.time()
        result = []
        for i, provider in enumerate(self._providers):
            if self._health[i]:
                result.append((i, provider))
            elif now - self._last_failure[i] > self._health_check_interval:
                self._health[i] = True
                result.append((i, provider))
        return result

    async def chat(self, messages, tools=None, system_prompt="", stream=True):
        last_error = None
        healthy = self._get_healthy_providers()
        if not healthy:
            raise ProviderFailoverError("所有 provider 均不可用")

        for idx, provider in healthy:
            try:
                result = await provider.chat(messages, tools, system_prompt, stream)
                self._current_index = idx
                self._health[idx] = True
                return result
            except Exception as e:
                self._health[idx] = False
                self._last_failure[idx] = time.time()
                last_error = e
                logger.warning(
                    "provider_failover",
                    failed=type(provider).__name__,
                    remaining=len(healthy) - 1,
                )
                continue

        raise ProviderFailoverError(f"所有 provider 均失败: {last_error}") from last_error

    def format_tool_result(self, role, tool_call_id, content):
        return self._providers[self._current_index].format_tool_result(role, tool_call_id, content)

    def format_assistant_message(self, text, tool_calls):
        return self._providers[self._current_index].format_assistant_message(text, tool_calls)

    def native_tools(self, registry):
        return self._providers[self._current_index].native_tools(registry)

    @property
    def tool_result_role(self) -> str:
        return self._providers[self._current_index].tool_result_role