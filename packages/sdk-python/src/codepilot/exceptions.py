"""Exception hierarchy for the CodePilot SDK."""

from __future__ import annotations


class CodePilotError(Exception):
    """Base class for all CodePilot SDK errors."""


class CodePilotNotStartedError(CodePilotError):
    """Raised when an operation is attempted before the client is started."""


class CodePilotBinaryNotFoundError(CodePilotError):
    """Raised when the codepilot binary cannot be located on the system."""


class CodePilotRequestError(CodePilotError):
    """Raised when the codepilot sidecar returns an error response."""

    def __init__(self, code: int, message: str) -> None:
        self.code = code
        self.message = message
        super().__init__(f"[{code}] {message}")


class CodePilotTimeoutError(CodePilotError):
    """Raised when a request times out waiting for a response."""


class CodePilotConnectionError(CodePilotError):
    """Raised when the connection to the codepilot sidecar is lost."""
