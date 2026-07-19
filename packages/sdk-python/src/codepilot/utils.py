"""Utility helpers: binary discovery and NDJSON (de)serialization."""

from __future__ import annotations

import json
import os
import shutil
from typing import Any

from .exceptions import CodePilotBinaryNotFoundError

# Candidate binary names across platforms (codepilot, the .cmd shim on Windows).
_BINARY_NAMES = ("codepilot", "codepilot.cmd", "codepilot.exe")


def find_codepilot_binary() -> str | None:
    """Search PATH for the codepilot binary.

    Returns the absolute path if found, otherwise ``None``. Honors the
    ``CODEPILOT_BINARY`` environment variable when set.
    """
    env_path = os.environ.get("CODEPILOT_BINARY")
    if env_path and os.path.isfile(env_path):
        return env_path

    for name in _BINARY_NAMES:
        found = shutil.which(name)
        if found:
            return found
    return None


def ensure_binary_installed() -> str:
    """Return the codepilot binary path or raise if it cannot be found."""
    path = find_codepilot_binary()
    if path is None:
        raise CodePilotBinaryNotFoundError(
            "codepilot binary not found on PATH. Install CodePilot or set "
            "the CODEPILOT_BINARY environment variable to its absolute path."
        )
    return path


def parse_ndjson_line(line: str) -> dict:
    """Parse a single NDJSON line into a dict.

    Raises ``ValueError`` if the line is empty or not valid JSON.
    """
    stripped = line.strip()
    if not stripped:
        raise ValueError("empty NDJSON line")
    return json.loads(stripped)


def serialize_ndjson(obj: dict) -> str:
    """Serialize a dict to a single NDJSON line (no trailing newline)."""
    return json.dumps(obj, separators=(",", ":"), default=_json_default)


def _json_default(obj: Any) -> Any:
    """Fallback serializer for objects json.dumps cannot handle by default."""
    from datetime import datetime

    if isinstance(obj, datetime):
        return obj.isoformat()
    raise TypeError(f"Object of type {type(obj).__name__} is not JSON serializable")
