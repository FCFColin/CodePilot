"""hooks/builtin 重导出模块测试。

验证 builtin.py 的 __all__ 导出与 hooks.commit/lint 一致。
"""

from __future__ import annotations

import codepilot.hooks.builtin as builtin
from codepilot.hooks.commit import GitCommitHook
from codepilot.hooks.lint import LintHook


class TestBuiltinReexports:
    """重导出验证。"""

    def test_reexports_lint_hook(self) -> None:
        assert builtin.LintHook is LintHook

    def test_reexports_git_commit_hook(self) -> None:
        assert builtin.GitCommitHook is GitCommitHook