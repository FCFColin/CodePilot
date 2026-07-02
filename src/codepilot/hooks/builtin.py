"""内置 Hook 实现（向后兼容）。

LintHook 和 GitCommitHook 已拆分为独立模块：
- hooks/lint.py: LintHook
- hooks/commit.py: GitCommitHook

本模块保留以兼容 `from codepilot.hooks.builtin import LintHook` 等旧导入。
"""

from codepilot.hooks.commit import GitCommitHook
from codepilot.hooks.lint import LintHook

__all__ = ["LintHook", "GitCommitHook"]
