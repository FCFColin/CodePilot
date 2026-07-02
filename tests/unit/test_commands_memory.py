"""MemoryCommands 补充单元测试。

通过 mock App 验证 memory 命令处理逻辑。
"""

from __future__ import annotations

from unittest.mock import AsyncMock, Mock

import pytest

from codepilot.commands.memory import MemoryCommands


class TestMemoryCommands:
    """记忆命令。"""

    @pytest.mark.asyncio
    async def test_no_memory_manager(self) -> None:
        app = Mock()
        app.memory_manager = None
        app.display = Mock()
        app.display.console = Mock()
        cmd = MemoryCommands(app)
        result = await cmd.handle_memory_command("list")
        assert result is False
        app.display.console.print.assert_called_once()

    @pytest.mark.asyncio
    async def test_add_memory(self) -> None:
        app = Mock()
        app.memory_manager = Mock()
        app.display = Mock()
        app.display.console = Mock()
        cmd = MemoryCommands(app)
        result = await cmd.handle_memory_command("add remember this")
        assert result is False
        app.memory_manager.save_project_memory.assert_called_once_with("remember this")

    @pytest.mark.asyncio
    async def test_add_without_text_lists_memories(self) -> None:
        app = Mock()
        app.memory_manager = Mock()
        app.memory_manager.list_memories.return_value = {
            "project": ["mem1"],
            "global": [],
        }
        app.display = Mock()
        app.display.console = Mock()
        cmd = MemoryCommands(app)
        result = await cmd.handle_memory_command("add")
        assert result is False
        app.memory_manager.list_memories.assert_called_once()

    @pytest.mark.asyncio
    async def test_clear_memory(self) -> None:
        app = Mock()
        app.memory_manager = Mock()
        app.display = Mock()
        app.display.console = Mock()
        cmd = MemoryCommands(app)
        result = await cmd.handle_memory_command("clear")
        assert result is False
        app.memory_manager.clear_all_memories.assert_called_once()

    @pytest.mark.asyncio
    async def test_list_memories_with_project_and_global(self) -> None:
        app = Mock()
        app.memory_manager = Mock()
        app.memory_manager.list_memories.return_value = {
            "project": ["mem1", "mem2"],
            "global": [{"text": "gmem1"}, {"text": "gmem2"}],
        }
        app.display = Mock()
        app.display.console = Mock()
        cmd = MemoryCommands(app)
        result = await cmd.handle_memory_command("")
        assert result is False
        app.memory_manager.list_memories.assert_called_once()

    @pytest.mark.asyncio
    async def test_list_memories_empty(self) -> None:
        app = Mock()
        app.memory_manager = Mock()
        app.memory_manager.list_memories.return_value = {
            "project": [],
            "global": [],
        }
        app.display = Mock()
        app.display.console = Mock()
        cmd = MemoryCommands(app)
        result = await cmd.handle_memory_command("")
        assert result is False