"""MCP Sandbox Proxy for MCP tool calls (CX02).

Provides path and command validation for MCP tool arguments,
bringing MCP tools to the same security level as built-in tools.
"""

from __future__ import annotations

from typing import Any

import structlog

from codepilot.security.sandbox import ValidationResult
from codepilot.tools.registry import SandboxProtocol

logger = structlog.get_logger(__name__)

_PATH_KEYS = frozenset(
    {
        "path",
        "file_path",
        "file",
        "filename",
        "filepath",
        "directory",
        "dir",
        "folder",
        "destination",
        "dest",
        "output_path",
        "output",
        "input_path",
        "input",
    }
)

_COMMAND_KEYS = frozenset(
    {
        "command",
        "cmd",
        "shell_command",
        "shell",
        "script",
        "exec",
        "run",
    }
)


class MCPSandboxProxy:
    """Sandbox proxy for MCP tool calls.

    Validates file paths and shell commands in MCP tool arguments
    against workspace boundaries, providing the same security level
    as built-in tools.
    """

    def __init__(self, sandbox: SandboxProtocol) -> None:
        self._sandbox = sandbox

    def validate_arguments(
        self, tool_name: str, arguments: dict[str, Any]
    ) -> ValidationResult:
        """Validate MCP tool arguments for path and command safety.

        Args:
            tool_name: MCP tool name (for logging).
            arguments: MCP tool arguments dict.

        Returns:
            ValidationResult indicating whether the arguments are safe.
        """
        for key in _PATH_KEYS:
            if key in arguments:
                val = arguments[key]
                if isinstance(val, str) and val:
                    result = self._sandbox.validate_path(val, operation="read")
                    if not result.is_safe:
                        logger.warning(
                            "MCP tool path validation failed",
                            tool_name=tool_name,
                            key=key,
                            reason=result.reason,
                        )
                        return result

        for key in _COMMAND_KEYS:
            if key in arguments:
                val = arguments[key]
                if isinstance(val, str) and val:
                    result = self._sandbox.validate_command(val)
                    if not result.is_safe:
                        logger.warning(
                            "MCP tool command validation failed",
                            tool_name=tool_name,
                            key=key,
                            reason=result.reason,
                        )
                        return result

        return ValidationResult(is_safe=True, reason="OK")


__all__ = ["MCPSandboxProxy"]
