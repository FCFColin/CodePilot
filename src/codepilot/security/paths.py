"""路径解析公共函数。

提供 resolve_workspace_path 函数，统一路径解析与 workspace 边界校验逻辑。
确保解析后的路径不逃逸 workspace_root 或 allowed_dirs，防止路径遍历攻击。
"""

from __future__ import annotations

import os

from codepilot_foundation.exceptions import SecurityError


def resolve_workspace_path(
    path: str,
    workspace_root: str,
    *,
    allowed_dirs: list[str] | None = None,
) -> str:
    """解析路径并校验 workspace 边界。

    将 path 相对 workspace_root 解析为绝对路径（realpath 展开符号链接与 ..），
    并校验解析后的路径不逃逸 workspace_root 或 allowed_dirs 中的任意目录。

    os.path.join 的特性：若 path 为绝对路径，则忽略 workspace_root，
    直接返回 os.path.realpath(path)。

    Args:
        path: 待解析路径（相对或绝对）。
        workspace_root: 工作区根目录。
        allowed_dirs: 额外允许的目录列表（可选）。配置后，路径不仅可以在
            workspace_root 内，也可以在这些目录内。与 Sandbox.allowed_dirs
            语义一致，确保文件工具与沙箱行为统一。

    Returns:
        解析后的绝对路径。

    Raises:
        SecurityError: 解析后路径逃逸 workspace_root 且不在任何 allowed_dirs 内时抛出。
        OSError: 路径解析发生 I/O 异常时抛出。
    """
    resolved = os.path.realpath(os.path.join(workspace_root, path))
    real_workspace = os.path.realpath(workspace_root)

    # Windows 兼容：normcase 处理大小写与分隔符差异
    norm_resolved = os.path.normcase(resolved)
    norm_workspace = os.path.normcase(real_workspace)

    # 检查是否在 workspace_root 内
    if norm_resolved == norm_workspace:
        return resolved
    if norm_resolved.startswith(norm_workspace + os.sep):
        return resolved

    # H-02: 检查是否在 allowed_dirs 内（与 Sandbox 语义一致）
    if allowed_dirs:
        for allowed_dir in allowed_dirs:
            real_allowed = os.path.realpath(allowed_dir)
            norm_allowed = os.path.normcase(real_allowed)
            if norm_resolved == norm_allowed:
                return resolved
            if norm_resolved.startswith(norm_allowed + os.sep):
                return resolved

    raise SecurityError(
        f"path escapes workspace root: {resolved} (workspace={real_workspace})"
    )


__all__ = ["resolve_workspace_path"]
