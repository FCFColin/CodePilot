"""ToolExecutor 补充单元测试。

覆盖：execute 方法的各种路径、execute_with_timing 计时、超时重试、异常处理。
"""

from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock

import pytest

from codepilot.agent.tool_executor import ToolExecutor
from codepilot.providers.base import ToolCall
from codepilot.tools.registry import ToolResult


@pytest.fixture
def tool_registry() -> MagicMock:
    registry = MagicMock()
    return registry


@pytest.fixture
def executor(tool_registry: MagicMock) -> ToolExecutor:
    return ToolExecutor(tool_registry)


class TestToolExecutor:
    """ToolExecutor 核心逻辑。"""

    async def test_execute_success(self, executor: ToolExecutor, tool_registry: MagicMock) -> None:
        mock_tool = AsyncMock()
        mock_tool.execute.return_value = ToolResult.ok("result data")
        mock_tool.idempotent = True
        tool_registry.get.return_value = mock_tool
        tc = ToolCall(id="1", name="read_file", arguments={"path": "/x"})
        result = await executor.execute(tc)
        assert result.success
        assert "result" in str(result)

    async def test_execute_tool_not_found(self, executor: ToolExecutor, tool_registry: MagicMock) -> None:
        tool_registry.get.return_value = None
        tc = ToolCall(id="1", name="nonexistent", arguments={})
        result = await executor.execute(tc)
        assert not result.success
        assert "unknown tool" in str(result)

    async def test_execute_raises_exception(self, executor: ToolExecutor, tool_registry: MagicMock) -> None:
        mock_tool = AsyncMock()
        mock_tool.execute.side_effect = ValueError("internal error")
        mock_tool.idempotent = True
        tool_registry.get.return_value = mock_tool
        tc = ToolCall(id="1", name="read_file", arguments={})
        result = await executor.execute(tc)
        assert not result.success

    async def test_timeout_on_idempotent_tool_retries(self, executor: ToolExecutor, tool_registry: MagicMock) -> None:
        mock_tool = AsyncMock()
        mock_tool.idempotent = True
        mock_tool.execute.side_effect = [TimeoutError("timeout"), ToolResult.ok("retry ok")]
        tool_registry.get.return_value = mock_tool
        tc = ToolCall(id="1", name="read_file", arguments={})
        result = await executor.execute(tc)
        assert result.success
        assert mock_tool.execute.call_count == 2

    async def test_timeout_on_idempotent_retry_fails(self, executor: ToolExecutor, tool_registry: MagicMock) -> None:
        mock_tool = AsyncMock()
        mock_tool.idempotent = True
        mock_tool.execute.side_effect = [TimeoutError("timeout"), TimeoutError("retry also failed")]
        tool_registry.get.return_value = mock_tool
        tc = ToolCall(id="1", name="read_file", arguments={})
        result = await executor.execute(tc)
        assert not result.success
        assert "retry failed" in str(result)

    async def test_timeout_on_non_idempotent_tool(self, executor: ToolExecutor, tool_registry: MagicMock) -> None:
        mock_tool = AsyncMock()
        mock_tool.idempotent = False
        mock_tool.execute.side_effect = TimeoutError("timeout")
        tool_registry.get.return_value = mock_tool
        tc = ToolCall(id="1", name="write_file", arguments={})
        result = await executor.execute(tc)
        assert not result.success
        assert "non-idempotent" in str(result)

    async def test_execute_with_timing_returns_duration(self, executor: ToolExecutor, tool_registry: MagicMock) -> None:
        mock_tool = AsyncMock()
        mock_tool.execute.return_value = ToolResult.ok("ok")
        mock_tool.idempotent = True
        tool_registry.get.return_value = mock_tool
        tc = ToolCall(id="1", name="read_file", arguments={})
        result, duration_ms = await executor.execute_with_timing(tc)
        assert result.success
        assert duration_ms >= 0