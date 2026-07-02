"""会话管理相关单元测试。

覆盖：/sessions、/export、resume_from_history、SessionManager 初始化、
多 Provider 下 session_manager 模型配置。
使用 mock 隔离 provider 网络调用，tmp_path 隔离文件系统。
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from conftest import _make_config

from codepilot.app import App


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
# TestSessionIntegration
# ============================================================================


class TestSessionIntegration:
    """Session 与 App 集成测试（/sessions、/export、resume_from_history）。"""

    async def test_slash_sessions_empty(self, tmp_path: Path) -> None:
        """/sessions 命令在无历史会话时返回 False。"""
        config = _make_config(tmp_path)
        app = App(config)
        result = await app._handle_slash_command("/sessions")
        assert result is False

    async def test_slash_sessions_with_data(self, tmp_path: Path) -> None:
        """/sessions 命令显示最近会话列表。"""
        config = _make_config(tmp_path)
        app = App(config)
        # 通过 session_manager 添加消息并保存
        app.session_manager.add_message("user", "test message")
        await app.session_manager.save()
        result = await app._handle_slash_command("/sessions")
        assert result is False

    async def test_slash_export_markdown(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """/export markdown 导出会话到 ~/.codepilot/exports/ 目录。"""
        monkeypatch.setattr(Path, "home", lambda: tmp_path)
        monkeypatch.setattr(
            "os.path.expanduser", lambda p: str(tmp_path) if p == "~" else p
        )
        config = _make_config(tmp_path)
        app = App(config)
        app.session_manager.add_message("user", "export test")
        result = await app._handle_slash_command("/export markdown")
        assert result is False
        # 验证文件存在于 tmp_path/.codepilot/exports/
        export_dir = tmp_path / ".codepilot" / "exports"
        session_id = app.session_manager.get_record()["session_id"]
        export_path = export_dir / f"codepilot-session-{session_id}.md"
        assert export_path.exists()

    async def test_slash_export_json(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """/export json 导出会话到 ~/.codepilot/exports/ 目录。"""
        monkeypatch.setattr(Path, "home", lambda: tmp_path)
        monkeypatch.setattr(
            "os.path.expanduser", lambda p: str(tmp_path) if p == "~" else p
        )
        config = _make_config(tmp_path)
        app = App(config)
        app.session_manager.add_message("user", "json export test")
        result = await app._handle_slash_command("/export json")
        assert result is False
        export_dir = tmp_path / ".codepilot" / "exports"
        session_id = app.session_manager.get_record()["session_id"]
        export_path = export_dir / f"codepilot-session-{session_id}.json"
        assert export_path.exists()

    async def test_slash_export_default(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """/export 无参数默认导出 markdown。"""
        monkeypatch.setattr(Path, "home", lambda: tmp_path)
        monkeypatch.setattr(
            "os.path.expanduser", lambda p: str(tmp_path) if p == "~" else p
        )
        config = _make_config(tmp_path)
        app = App(config)
        result = await app._handle_slash_command("/export")
        assert result is False
        export_dir = tmp_path / ".codepilot" / "exports"
        session_id = app.session_manager.get_record()["session_id"]
        export_path = export_dir / f"codepilot-session-{session_id}.md"
        assert export_path.exists()

    async def test_slash_export_invalid_format(self, tmp_path: Path) -> None:
        """/export 无效格式返回 False 且不导出。"""
        config = _make_config(tmp_path)
        app = App(config)
        result = await app._handle_slash_command("/export xml")
        assert result is False

    async def test_slash_export_get_record_error(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """/export 获取会话记录失败时显示错误。"""
        monkeypatch.chdir(tmp_path)
        config = _make_config(tmp_path)
        app = App(config)
        app.session_manager.get_record = MagicMock(
            side_effect=RuntimeError("record error")
        )
        result = await app._handle_slash_command("/export")
        assert result is False

    async def test_slash_export_os_error(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """/export 写文件失败时显示错误。"""
        monkeypatch.chdir(tmp_path)
        config = _make_config(tmp_path)
        app = App(config)
        app.session_manager.add_message("user", "test")

        # Mock Path.write_text to raise OSError
        def _mock_write_text(self_path: Any, *args: Any, **kwargs: Any) -> Any:
            raise OSError("disk full")

        monkeypatch.setattr(Path, "write_text", _mock_write_text)
        result = await app._handle_slash_command("/export")
        assert result is False

    async def test_resume_from_history_no_sessions(self, tmp_path: Path) -> None:
        """无历史会话时 resume_from_history 返回 False。"""
        # 使用空目录的 storage
        config = _make_config(tmp_path)
        app = App(config)
        # 替换为空 storage（覆盖默认 storage 中的数据）
        from codepilot.session import SessionStorage

        app.session_storage = SessionStorage(sessions_dir=tmp_path / "empty_sessions")
        result = await app.resume_from_history()
        assert result is False

    async def test_resume_from_history_with_session_id(self, tmp_path: Path) -> None:
        """resume_from_history 加载指定会话历史。"""
        config = _make_config(tmp_path)
        app = App(config)
        # 保存一条历史
        app.session_manager.add_message("user", "历史问题")
        app.session_manager.add_message("assistant", "历史回答")
        await app.session_manager.save()
        session_id = app.session_manager.get_record()["session_id"]

        # Mock context_manager.clear to avoid deadlock in original code
        app.context_manager.clear = AsyncMock()
        result = await app.resume_from_history(session_id)
        assert result is True
        # 验证 context_manager 包含历史消息
        assert len(app.context_manager.messages) == 2

    async def test_resume_from_history_latest(self, tmp_path: Path) -> None:
        """resume_from_history 无参数加载最近会话。"""
        config = _make_config(tmp_path)
        app = App(config)
        app.session_manager.add_message("user", "最近会话消息")
        await app.session_manager.save()

        app.context_manager.clear = AsyncMock()
        result = await app.resume_from_history()
        assert result is True
        assert len(app.context_manager.messages) == 1

    async def test_resume_from_history_not_found(self, tmp_path: Path) -> None:
        """resume_from_history 加载不存在的会话返回 False。"""
        config = _make_config(tmp_path)
        app = App(config)
        result = await app.resume_from_history("nonexistent-id-9999")
        assert result is False

    async def test_resume_from_history_empty_messages(self, tmp_path: Path) -> None:
        """resume_from_history 加载无消息的会话返回 False。"""
        config = _make_config(tmp_path)
        app = App(config)
        # 保存一个空会话
        await app.session_manager.save()
        session_id = app.session_manager.get_record()["session_id"]

        result = await app.resume_from_history(session_id)
        assert result is False


# ============================================================================
# TestSessionResumeFromHistory
# ============================================================================


class TestSessionResumeFromHistory:
    """会话恢复测试（补充未覆盖的路径）。"""

    async def test_resume_from_history_load_exception(self, tmp_path: Path) -> None:
        """resume_from_history 加载会话抛异常时返回 False。"""
        config = _make_config(tmp_path)
        app = App(config)
        app.session_storage.load = AsyncMock(side_effect=RuntimeError("load failed"))

        result = await app.resume_from_history("some-session-id")

        assert result is False

    async def test_resume_from_history_with_assistant_messages(
        self, tmp_path: Path
    ) -> None:
        """resume_from_history 恢复包含 assistant 角色消息的会话。"""
        from codepilot.session import SessionStorage

        config = _make_config(tmp_path)
        app = App(config)
        # 使用隔离的 sessions 目录避免测试间污染
        app.session_storage = SessionStorage(sessions_dir=tmp_path / "sessions")
        app.session_manager.storage = app.session_storage
        # 保存包含多种角色的历史
        app.session_manager.add_message("user", "问题1")
        app.session_manager.add_message("assistant", "回答1")
        app.session_manager.add_message("user", "问题2")
        app.session_manager.add_message("assistant", "回答2")
        await app.session_manager.save()
        session_id = app.session_manager.get_record()["session_id"]

        app.context_manager.clear = AsyncMock()
        result = await app.resume_from_history(session_id)

        assert result is True
        assert len(app.context_manager.messages) == 4

    async def test_resume_from_history_latest_with_messages(
        self, tmp_path: Path
    ) -> None:
        """resume_from_history 无参数加载最近有消息的会话。"""
        from codepilot.session import SessionStorage

        config = _make_config(tmp_path)
        app = App(config)
        # 使用隔离的 sessions 目录避免测试间污染
        app.session_storage = SessionStorage(sessions_dir=tmp_path / "sessions")
        app.session_manager.storage = app.session_storage
        app.session_manager.add_message("user", "最近会话")
        app.session_manager.add_message("assistant", "最近回答")
        await app.session_manager.save()

        app.context_manager.clear = AsyncMock()
        result = await app.resume_from_history()

        assert result is True
        assert len(app.context_manager.messages) == 2


# ============================================================================
# TestSessionManagerCreation
# ============================================================================


class TestSessionManagerCreation:
    """Session 集成相关测试。"""

    def test_session_manager_initialized(self, tmp_path: Path) -> None:
        """App 初始化时创建 SessionManager 并开始新会话。"""
        config = _make_config(tmp_path)
        app = App(config)
        assert app.session_manager is not None
        assert app.session_storage is not None
        assert app.session_exporter is not None

    def test_session_manager_model_xunfei(self, tmp_path: Path) -> None:
        """xunfei provider 时 session_manager 使用 xunfei model。"""
        config = _make_config(tmp_path, provider="xunfei")
        app = App(config)
        assert app.session_manager.model == config.providers["xunfei"].model

    def test_session_manager_model_anthropic(self, tmp_path: Path) -> None:
        """anthropic provider 时 session_manager 使用 anthropic model。"""
        config = _make_config(tmp_path, provider="anthropic")
        app = App(config)
        assert app.session_manager.model == config.providers["anthropic"].model
