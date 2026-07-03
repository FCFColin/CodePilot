"""Provider 相关单元测试。

覆盖：Provider 创建、多 Provider 配置、Provider 初始化错误、
_recreate_provider_and_loop。
使用 mock 隔离 provider 网络调用，tmp_path 隔离文件系统。
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from conftest import _make_config
from pydantic import SecretStr

from codepilot.app import App, create_app
from codepilot.app_factory import create_provider
from codepilot.config import (
    Config,
    ProviderConfig,
    SecurityConfig,
)
from codepilot_foundation.exceptions import CodePilotError
from codepilot.providers._impl.anthropic import AnthropicProvider
from codepilot.providers._impl.openai_compat import OpenAICompatProvider


# ============================================================================
# 辅助函数
# ============================================================================


@pytest.fixture(autouse=True)
def _autouse_clear_codepilot_env(monkeypatch: pytest.MonkeyPatch) -> None:
    """自动清除所有 CODEPILOT_ 前缀的环境变量，避免测试间污染。"""
    for key in list(os.environ.keys()):
        if key.startswith("CODEPILOT_"):
            monkeypatch.delenv(key, raising=False)


# ============================================================================
# TestProviderCreation
# ============================================================================


class TestProviderCreation:
    """Provider 创建测试。"""

    def test_app_creates_xunfei_provider(self, tmp_path: Path) -> None:
        """App 使用 xunfei provider 时创建 OpenAICompatProvider。"""
        config = _make_config(tmp_path, provider="xunfei")
        app = App(config)
        assert isinstance(app.provider, OpenAICompatProvider)

    def test_app_creates_anthropic_provider(self, tmp_path: Path) -> None:
        """App 使用 anthropic provider 时创建 AnthropicProvider。"""
        config = _make_config(tmp_path, provider="anthropic")
        app = App(config)
        assert isinstance(app.provider, AnthropicProvider)


# ============================================================================
# TestMultiProviderAppCreation
# ============================================================================


class TestMultiProviderAppCreation:
    """多 Provider 配置下 App 创建测试。"""

    def _make_multi_provider_config(
        self,
        tmp_path: Path,
        active_provider: str = "provider_a",
    ) -> Config:
        """构造带 providers 字典的测试用 Config。"""
        return Config(
            provider=active_provider,
            providers={
                "provider_a": ProviderConfig(
                    type="openai",
                    api_key=SecretStr("sk-test-a"),
                    base_url="https://a.example.com/v1",
                    model="model-a",
                ),
                "provider_b": ProviderConfig(
                    type="anthropic",
                    api_key=SecretStr("sk-test-b"),
                    base_url="https://b.example.com",
                    model="model-b",
                ),
            },
            security=SecurityConfig(
                workspace_root=str(tmp_path),
                blocked_paths=[],
            ),
        )

    def test_app_creates_openai_compat_from_provider_config(
        self, tmp_path: Path
    ) -> None:
        """providers 中 type=openai 时创建 OpenAICompatProvider。"""
        config = self._make_multi_provider_config(tmp_path, "provider_a")
        app = App(config)
        assert isinstance(app.provider, OpenAICompatProvider)

    def test_app_creates_anthropic_from_provider_config(self, tmp_path: Path) -> None:
        """providers 中 type=anthropic 时创建 AnthropicProvider。"""
        config = self._make_multi_provider_config(tmp_path, "provider_b")
        app = App(config)
        assert isinstance(app.provider, AnthropicProvider)

    def test_session_manager_model_from_providers(self, tmp_path: Path) -> None:
        """providers 格式时 session_manager 使用正确的模型名。"""
        config = self._make_multi_provider_config(tmp_path, "provider_a")
        app = App(config)
        assert app.session_manager.model == "model-a"

    async def test_slash_provider_shows_available_providers(
        self, tmp_path: Path
    ) -> None:
        """/provider 无参数时显示可用 provider 列表。"""
        config = self._make_multi_provider_config(tmp_path)
        app = App(config)
        result = await app._handle_slash_command("/provider")
        assert result is False

    async def test_slash_provider_switch_to_other_provider(
        self, tmp_path: Path
    ) -> None:
        """/provider 切换到 providers 中的其他 provider。"""
        config = self._make_multi_provider_config(tmp_path, "provider_a")
        app = App(config)
        result = await app._handle_slash_command("/provider provider_b")
        assert result is False
        assert config.provider == "provider_b"

    async def test_slash_model_updates_providers_dict(self, tmp_path: Path) -> None:
        """/model 更新 providers 字典中的活跃 provider 模型。"""
        config = self._make_multi_provider_config(tmp_path, "provider_a")
        app = App(config)
        result = await app._handle_slash_command("/model new-model-a")
        assert result is False
        assert config.providers["provider_a"].model == "new-model-a"


# ============================================================================
# TestProviderInitializationError
# ============================================================================


class TestProviderInitializationError:
    """provider 初始化错误处理测试。"""

    def test_create_provider_unknown_raises_error(self, tmp_path: Path) -> None:
        """_create_provider 对未知 provider 抛出 CodePilotError。"""
        config = _make_config(tmp_path)
        config.provider = "unknown_provider"
        with pytest.raises(CodePilotError, match="未知的 provider"):
            create_provider(config)

    def test_app_init_with_unknown_provider_raises(self, tmp_path: Path) -> None:
        """App 初始化时未知 provider 抛出 CodePilotError。"""
        config = _make_config(tmp_path)
        config.provider = "nonexistent"
        with pytest.raises(CodePilotError, match="未知的 provider"):
            App(config)

    def test_create_provider_error_message_lists_available(
        self, tmp_path: Path
    ) -> None:
        """错误信息中列出可用 provider。"""
        config = _make_config(tmp_path)
        config.provider = "invalid"
        with pytest.raises(CodePilotError) as exc_info:
            create_provider(config)
        error_msg = str(exc_info.value)
        assert "xunfei" in error_msg
        assert "deepseek" in error_msg
        assert "anthropic" in error_msg


# ============================================================================
# TestRecreateProviderAndLoop
# ============================================================================


class TestRecreateProviderAndLoop:
    """_recreate_provider_and_loop 测试。"""

    async def test_recreate_updates_provider(self, tmp_path: Path) -> None:
        """_recreate_provider_and_loop 更新 provider 引用。"""
        config = _make_config(tmp_path)
        app = App(config)
        original_provider = app.provider
        app._recreate_provider_and_loop()
        # provider 应被重新创建（不同实例）
        assert app.provider is not original_provider
        # agent_loop 也应被重新创建
        assert app.agent_loop is not None

    async def test_recreate_updates_compressor_provider(self, tmp_path: Path) -> None:
        """_recreate_provider_and_loop 更新 compressor 的 provider 引用。"""
        config = _make_config(tmp_path)
        app = App(config)
        app._recreate_provider_and_loop()
        if app.context_manager.compressor is not None:
            assert app.context_manager.compressor.provider is app.provider

    async def test_recreate_preserves_tool_registry(self, tmp_path: Path) -> None:
        """_recreate_provider_and_loop 保持 tool_registry 不变。"""
        config = _make_config(tmp_path)
        app = App(config)
        original_registry = app.tool_registry
        app._recreate_provider_and_loop()
        assert app.tool_registry is original_registry

    async def test_recreate_preserves_context_manager(self, tmp_path: Path) -> None:
        """_recreate_provider_and_loop 保持 context_manager 不变。"""
        config = _make_config(tmp_path)
        app = App(config)
        original_cm = app.context_manager
        app._recreate_provider_and_loop()
        assert app.context_manager is original_cm
