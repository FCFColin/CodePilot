"""app.py 单元测试 - 覆盖 App 初始化与边界情况。"""

from __future__ import annotations

from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from codepilot.app import App, create_app
from codepilot.config import Config, ProviderConfig, SecurityConfig
from pydantic import SecretStr


def _minimal_config(tmp_path: Path) -> Config:
    return Config(
        provider="test",
        providers={
            "test": ProviderConfig(
                type="openai",
                api_key=SecretStr("sk-test"),
                base_url="https://test.example.com/v1",
                model="test-model",
            )
        },
        security=SecurityConfig(workspace_root=str(tmp_path)),
    )


class TestAppInit:
    """App 初始化测试。"""

    def test_app_initializes(self, tmp_path: Path) -> None:
        config = _minimal_config(tmp_path)
        app = App(config)
        assert app.config is config
        assert app.provider is not None
        assert app.sandbox is not None
        assert app.approval is not None
        assert app.undo_tracker is not None
        assert app.tool_registry is not None
        assert app.display is not None
        assert app.commands is not None

    def test_app_yolo_mode_logged(self, tmp_path: Path) -> None:
        config = _minimal_config(tmp_path)
        config.security.require_approval_for = []
        with patch.object(config.security, "require_approval_for", []):
            app = App(config)
            assert app.approval is not None


class TestAppRunSingle:
    """run_single 方法测试。"""

    @pytest.mark.asyncio
    async def test_run_single_normal(self, tmp_path: Path) -> None:
        config = _minimal_config(tmp_path)
        app = App(config)
        app.agent_loop.run = AsyncMock(return_value=None)
        await app.run_single("hello")
        app.agent_loop.run.assert_called_once_with("hello")

    @pytest.mark.asyncio
    async def test_run_single_too_long(self, tmp_path: Path) -> None:
        config = _minimal_config(tmp_path)
        app = App(config)
        app.display.on_error = AsyncMock()
        long_prompt = "x" * 10000
        await app.run_single(long_prompt)
        app.display.on_error.assert_called_once()

    @pytest.mark.asyncio
    async def test_run_single_keyboard_interrupt(self, tmp_path: Path) -> None:
        config = _minimal_config(tmp_path)
        app = App(config)
        app.agent_loop.run = AsyncMock(side_effect=KeyboardInterrupt)
        app.agent_loop.cancel = MagicMock()
        app.display.on_error = AsyncMock()
        await app.run_single("hello")
        app.agent_loop.cancel.assert_called_once()
        app.display.on_error.assert_called_once()

    @pytest.mark.asyncio
    async def test_run_single_codepilot_error(self, tmp_path: Path) -> None:
        from codepilot_foundation.exceptions import CodePilotError

        config = _minimal_config(tmp_path)
        app = App(config)
        app.agent_loop.run = AsyncMock(side_effect=CodePilotError("test error"))
        app.display.on_error = AsyncMock()
        await app.run_single("hello")
        app.display.on_error.assert_called_once()


class TestCreateApp:
    """create_app 工厂函数测试。"""

    @pytest.mark.asyncio
    async def test_create_app(self, tmp_path: Path) -> None:
        config = _minimal_config(tmp_path)
        with patch("codepilot.app.GitManager._detect_repo", new=AsyncMock(return_value=None)):
            app = await create_app(config)
            assert app.git_manager is not None