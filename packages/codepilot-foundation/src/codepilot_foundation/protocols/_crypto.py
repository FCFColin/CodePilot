from __future__ import annotations

from typing import Protocol, runtime_checkable


@runtime_checkable
class CryptographerProtocol(Protocol):
    def encrypt(self, plaintext: str) -> bytes: ...
    def decrypt(self, ciphertext: bytes) -> str: ...
    def rotate_key(self) -> None: ...
