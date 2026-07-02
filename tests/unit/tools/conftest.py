"""tests/unit/tools 共享 fixtures 和辅助类。"""

from __future__ import annotations

from typing import Any

from codepilot.security.sandbox import ValidationResult


class _MockSandbox:
    """模拟沙箱，按路径/命令黑名单拒绝。"""

    def __init__(
        self,
        reject_path_patterns: list[str] | None = None,
        reject_command_patterns: list[str] | None = None,
    ) -> None:
        self.reject_path_patterns = reject_path_patterns or []
        self.reject_command_patterns = reject_command_patterns or []

    def validate_path(self, path: str, operation: str = "read") -> ValidationResult:
        for pattern in self.reject_path_patterns:
            if pattern in path:
                return ValidationResult(
                    False, f"path matches blocked pattern: {pattern}"
                )
        return ValidationResult(True, "OK")

    def validate_command(self, command: str) -> ValidationResult:
        for pattern in self.reject_command_patterns:
            if pattern in command:
                return ValidationResult(
                    False, f"command matches blocked pattern: {pattern}"
                )
        return ValidationResult(True, "OK")


class _MockApproval:
    """模拟审批器，记录调用并按预设返回审批结果。"""

    def __init__(self, approved: bool = True) -> None:
        self.approved = approved
        self.calls: list[tuple[str, dict[str, Any]]] = []

    async def request_approval(self, operation: str, details: dict[str, Any]) -> bool:
        self.calls.append((operation, details))
        return self.approved


def _count_numbered_lines(output: str) -> int:
    """统计工具输出中带行号的行数（含 '→' 的行）。"""
    return sum(1 for line in output.splitlines() if "→" in line)
