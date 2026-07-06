"""PII 静态加密工具。

使用 cryptography.fernet 对敏感数据进行对称加密/解密。
密钥存储优先级：
1. OS keyring（keyring 包可用时）
2. ~/.codepilot/.enc_key 文件（回退方案）
"""

from __future__ import annotations

import os

from cryptography.fernet import Fernet

from codepilot_foundation.protocols._crypto import CryptographerProtocol


def _try_keyring() -> bytes | None:
    """尝试从 OS keyring 获取有效密钥。"""
    try:
        import keyring

        stored = keyring.get_password("codepilot", "encryption_key")
        if stored is not None:
            key = stored.encode()
            try:
                Fernet(key)
                return key  # type: ignore[no-any-return]
            except (ValueError, TypeError):
                pass

        key = Fernet.generate_key()
        keyring.set_password("codepilot", "encryption_key", key.decode())
        return key
    except Exception as e:
        logger = structlog.get_logger(__name__)
        logger.warning("无法从 OS keyring 获取或生成密钥", error=str(e))
        return None


def _try_file_key() -> bytes | None:
    """尝试从 ~/.codepilot/.enc_key 文件读取密钥。"""
    key_path = os.path.expanduser("~/.codepilot/.enc_key")
    if os.path.exists(key_path):
        with open(key_path, "rb") as f:
            return f.read()
    return None


def _generate_file_key() -> bytes:
    """生成新密钥并写入 ~/.codepilot/.enc_key（权限 0o600）。"""
    key_path = os.path.expanduser("~/.codepilot/.enc_key")
    os.makedirs(os.path.dirname(key_path), exist_ok=True)
    key = Fernet.generate_key()
    with open(key_path, "wb") as f:
        f.write(key)
    os.chmod(key_path, 0o600)
    return key


def _get_or_create_key() -> bytes:
    """获取或创建加密密钥。

    优先从 OS keyring 获取，不存在则生成新密钥并存储。
    回退到 ~/.codepilot/.enc_key 文件。
    """
    key = _try_keyring()
    if key is not None:
        return key
    key = _try_file_key()
    if key is not None:
        return key
    return _generate_file_key()


class FernetCryptographer(CryptographerProtocol):
    """基于 Fernet 的 CryptographerProtocol 实现。"""

    def __init__(self) -> None:
        self._fernet: Fernet | None = None

    def _get_fernet(self) -> Fernet:
        if self._fernet is None:
            self._fernet = Fernet(_get_or_create_key())
        return self._fernet

    def encrypt(self, plaintext: str) -> bytes:
        return self._get_fernet().encrypt(plaintext.encode())

    def decrypt(self, ciphertext: bytes) -> str:
        return self._get_fernet().decrypt(ciphertext).decode()

    def rotate_key(self) -> None:
        new_key = Fernet.generate_key()
        self._fernet = Fernet(new_key)


_cryptographer = FernetCryptographer()
_fernet: Fernet | None = None


def get_fernet() -> Fernet:
    """获取 Fernet 实例（懒初始化）。"""
    global _fernet
    if _fernet is None:
        _fernet = Fernet(_get_or_create_key())
    return _fernet


def encrypt(data: str) -> bytes:
    """加密字符串。"""
    return _cryptographer.encrypt(data)


def decrypt(token: bytes) -> str:
    """解密字符串。"""
    return _cryptographer.decrypt(token)


__all__ = ["encrypt", "decrypt", "get_fernet", "FernetCryptographer"]
