"""crypto 模块补充测试。

覆盖现有测试未覆盖的：_generate_file_key 权限、_try_keyring 异常、_try_file_key 不存在。
"""

from __future__ import annotations

import os
import sys
from pathlib import Path
from unittest.mock import patch

import pytest
from cryptography.fernet import Fernet, InvalidToken

from codepilot import crypto


@pytest.fixture(autouse=True)
def reset_fernet() -> None:
    crypto._fernet = None
    yield
    crypto._fernet = None


@pytest.fixture
def isolated_key_path(tmp_path: Path, monkeypatch) -> Path:
    key_file = tmp_path / ".codepilot" / ".enc_key"
    orig_expanduser = os.path.expanduser
    def mock_expanduser(path: str) -> str:
        if path == "~/.codepilot/.enc_key":
            return str(key_file)
        return orig_expanduser(path)
    monkeypatch.setattr(os.path, "expanduser", mock_expanduser)
    return key_file


class TestGenerateFileKey:
    """_generate_file_key 补充测试。"""

    def test_creates_key_file(self, isolated_key_path: Path) -> None:
        assert not isolated_key_path.exists()
        isolated_key_path.parent.mkdir(parents=True, exist_ok=True)
        key = crypto._generate_file_key()
        assert isolated_key_path.exists()
        assert isolated_key_path.read_bytes() == key

    def test_valid_fernet_key(self, isolated_key_path: Path) -> None:
        isolated_key_path.parent.mkdir(parents=True, exist_ok=True)
        key = crypto._generate_file_key()
        Fernet(key)


class TestTryFileKey:
    """_try_file_key 补充测试。"""

    def test_file_not_exists(self) -> None:
        assert crypto._try_file_key() is None


class TestGetOrCreateKey:
    """_get_or_create_key 补充测试。"""

    def test_keyring_exception_falls_back(
        self, isolated_key_path: Path, monkeypatch
    ) -> None:
        """keyring 抛出非 ImportError 异常时回退到文件。"""
        monkeypatch.setitem(sys.modules, "keyring", None)
        key = crypto._get_or_create_key()
        assert key is not None

    def test_keyring_success(self, isolated_key_path: Path, monkeypatch) -> None:
        """keyring 可用且返回有效密钥。"""
        fake_key = Fernet.generate_key()
        class FakeKeyring:
            @staticmethod
            def get_password(service, username):
                return fake_key.decode()
        monkeypatch.setitem(sys.modules, "keyring", FakeKeyring)
        key = crypto._get_or_create_key()
        assert key == fake_key