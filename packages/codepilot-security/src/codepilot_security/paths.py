from __future__ import annotations

import os

from codepilot_foundation.exceptions import SecurityError


def resolve_workspace_path(
    path: str,
    workspace_root: str,
    *,
    allowed_dirs: list[str] | None = None,
) -> str:
    resolved = os.path.realpath(os.path.join(workspace_root, path))
    real_workspace = os.path.realpath(workspace_root)

    norm_resolved = os.path.normcase(resolved)
    norm_workspace = os.path.normcase(real_workspace)

    if norm_resolved == norm_workspace:
        return resolved
    if norm_resolved.startswith(norm_workspace + os.sep):
        return resolved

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
