"""crypto 模块单元测试。

覆盖：encrypt/decrypt 往返、空字符串、Unicode、错误密钥、
get_fernet 单例、_get_or_create_key 的 keyring 不可用回退与已有密钥文件。
通过 fixture 重置全局 _fernet 单例，并用 tmp_path 隔离密钥文件。
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest
from cryptography.fernet import Fernet, InvalidToken

from codepilot import crypto

# ============================================================================
# Fixtures
# ============================================================================


@pytest.fixture(autouse=True)
def reset_fernet_singleton() -> None:
    """每个测试前重置全局 _fernet 单例，避免测试间相互污染。"""
    crypto._fernet = None
    yield
    crypto._fernet = None


@pytest.fixture
def isolated_key_path(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """将 ~/.codepilot/.enc_key 重定向到临时目录，避免污染真实文件系统。"""
    key_file = tmp_path / ".codepilot" / ".enc_key"
    orig_expanduser = os.path.expanduser

    def mock_expanduser(path: str) -> str:
        if path == "~/.codepilot/.enc_key":
            return str(key_file)
        return orig_expanduser(path)

    monkeypatch.setattr(os.path, "expanduser", mock_expanduser)
    return key_file


@pytest.fixture
def keyring_unavailable(monkeypatch: pytest.MonkeyPatch) -> None:
    """模拟 keyring 不可用：使 import keyring 抛出 ImportError。

    通过将 sys.modules['keyring'] 设为 None，Python 导入机制会抛出
    ImportError，从而触发 _get_or_create_key 的文件回退分支。
    """
    monkeypatch.setitem(sys.modules, "keyring", None)


# ============================================================================
# TestEncryptDecrypt
# ============================================================================


class TestEncryptDecrypt:
    """encrypt/decrypt 往返测试。"""

    def test_roundtrip_normal_string(self, isolated_key_path: Path) -> None:
        """普通字符串加密后解密还原。"""
        original = "hello world"
        token = crypto.encrypt(original)
        assert isinstance(token, bytes)
        assert crypto.decrypt(token) == original

    def test_roundtrip_empty_string(self, isolated_key_path: Path) -> None:
        """空字符串加密后解密还原。"""
        original = ""
        token = crypto.encrypt(original)
        assert crypto.decrypt(token) == original

    def test_roundtrip_unicode(self, isolated_key_path: Path) -> None:
        """Unicode（中文、emoji）加密后解密还原。"""
        original = "你好世界 🌍🎉 中文测试"
        token = crypto.encrypt(original)
        assert crypto.decrypt(token) == original

    def test_decrypt_with_wrong_key_raises(self, isolated_key_path: Path) -> None:
        """用错误密钥解密抛出 InvalidToken。"""
        token = crypto.encrypt("secret data")
        # 用另一个密钥构造 Fernet 实例解密
        wrong_fernet = Fernet(Fernet.generate_key())
        with pytest.raises(InvalidToken):
            wrong_fernet.decrypt(token)


# ============================================================================
# TestGetFernet
# ============================================================================


class TestGetFernet:
    """get_fernet 单例测试。"""

    def test_singleton(self, isolated_key_path: Path) -> None:
        """get_fernet 多次调用返回同一实例。"""
        f1 = crypto.get_fernet()
        f2 = crypto.get_fernet()
        assert f1 is f2


# ============================================================================
# TestGetOrCreateKey
# ============================================================================


class TestGetOrCreateKey:
    """_get_or_create_key 测试：keyring 回退与已有密钥文件。"""

    def test_keyring_unavailable_falls_back_to_file(
        self, isolated_key_path: Path, keyring_unavailable: None
    ) -> None:
        """keyring 不可用时回退到文件，并创建密钥文件。"""
        assert not isolated_key_path.exists()
        key = crypto._get_or_create_key()
        # 返回有效密钥
        assert isinstance(key, bytes)
        Fernet(key)  # 不抛异常
        # 密钥文件已创建
        assert isolated_key_path.exists()
        # 文件内容与返回值一致
        assert isolated_key_path.read_bytes() == key

    def test_existing_key_file_reused(
        self, isolated_key_path: Path, keyring_unavailable: None
    ) -> None:
        """已存在的密钥文件被复用，不重新生成。"""
        # 预置密钥文件
        existing_key = Fernet.generate_key()
        isolated_key_path.parent.mkdir(parents=True, exist_ok=True)
        isolated_key_path.write_bytes(existing_key)

        key = crypto._get_or_create_key()
        assert key == existing_key
