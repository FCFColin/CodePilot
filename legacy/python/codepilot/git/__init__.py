"""Git 集成子包。

提供 GitManager（仓库管理 + worktree 隔离）和 CommitMessageGenerator（提交信息生成）。
"""

from codepilot.git.commit import CommitMessageGenerator
from codepilot.git.manager import GitManager, WorktreeInfo

__all__ = ["GitManager", "CommitMessageGenerator", "WorktreeInfo"]
