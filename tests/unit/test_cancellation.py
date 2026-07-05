"""Tests for CancelledError handling."""
import pytest
from unittest.mock import AsyncMock, patch, MagicMock
from codepilot.agent.loop import AgentLoop


@pytest.mark.asyncio
async def test_cancel_sets_flag():
    """Calling cancel() should set _cancelled flag."""
    loop = AgentLoop.__new__(AgentLoop)
    loop._cancelled = False
    loop.cancel()
    assert loop._cancelled is True
