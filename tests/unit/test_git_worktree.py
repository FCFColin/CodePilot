"""Git worktree 隔离测试。

覆盖：GitManager worktree create/list/delete/switch 操作。
使用 tmp_path fixture 和真实 git 命令，禁止 mock git。
"""

from __future__ import annotations

import subprocess
from pathlib import Path

from codepilot.git import GitManager, WorktreeInfo


def _init_git_repo(repo_path: Path) -> None:
    """在指定路径初始化真实 git 仓库。"""
    subprocess.run(["git", "init"], cwd=repo_path, capture_output=True, check=True)
    subprocess.run(
        ["git", "config", "user.email", "test@test.com"],
        cwd=repo_path, capture_output=True, check=True,
    )
    subprocess.run(
        ["git", "config", "user.name", "test"],
        cwd=repo_path, capture_output=True, check=True,
    )
    # 创建初始提交（worktree 需要至少一个提交）
    (repo_path / "README.md").write_text("# Test Repo\n", encoding="utf-8")
    subprocess.run(["git", "add", "."], cwd=repo_path, capture_output=True, check=True)
    subprocess.run(
        ["git", "commit", "-m", "initial commit"],
        cwd=repo_path, capture_output=True, check=True,
    )


class TestWorktreeCreate:
    """create_worktree 测试。"""

    async def test_create_worktree_success(self, tmp_path: Path) -> None:
        """成功创建 worktree。"""
        _init_git_repo(tmp_path)
        manager = await GitManager.create(tmp_path)
        assert manager.is_git_repo()

        wt = await manager.create_worktree("feature-1")
        assert wt is not None
        assert wt.path.exists()
        assert "feature-1" in str(wt.path)
        assert wt.branch == "codepilot/feature-1"
        assert len(wt.head) > 0

    async def test_create_worktree_custom_branch(self, tmp_path: Path) -> None:
        """使用自定义分支名创建 worktree。"""
        _init_git_repo(tmp_path)
        manager = await GitManager.create(tmp_path)

        wt = await manager.create_worktree("feat", branch="custom/branch")
        assert wt is not None
        assert wt.branch == "custom/branch"

    async def test_create_worktree_no_repo(self, tmp_path: Path) -> None:
        """非 git 仓库返回 None。"""
        manager = GitManager(tmp_path)
        wt = await manager.create_worktree("test")
        assert wt is None


class TestWorktreeList:
    """list_worktrees 测试。"""

    async def test_list_worktrees_includes_main(self, tmp_path: Path) -> None:
        """list_worktrees 包含主工作区。"""
        _init_git_repo(tmp_path)
        manager = await GitManager.create(tmp_path)

        worktrees = await manager.list_worktrees()
        assert len(worktrees) >= 1
        # 第一个应该是主工作区
        assert any(wt.is_main for wt in worktrees)

    async def test_list_worktrees_after_create(self, tmp_path: Path) -> None:
        """创建 worktree 后列表包含它。"""
        _init_git_repo(tmp_path)
        manager = await GitManager.create(tmp_path)

        await manager.create_worktree("feature-a")
        worktrees = await manager.list_worktrees()
        assert len(worktrees) >= 2  # 主 + 新创建的

    async def test_list_worktrees_no_repo(self, tmp_path: Path) -> None:
        """非 git 仓库返回空列表。"""
        manager = GitManager(tmp_path)
        worktrees = await manager.list_worktrees()
        assert worktrees == []


class TestWorktreeDelete:
    """delete_worktree 测试。"""

    async def test_delete_worktree_success(self, tmp_path: Path) -> None:
        """成功删除 worktree。"""
        _init_git_repo(tmp_path)
        manager = await GitManager.create(tmp_path)

        wt = await manager.create_worktree("to-delete")
        assert wt is not None

        success = await manager.delete_worktree(wt.path)
        assert success is True

        # 验证已从列表中移除
        worktrees = await manager.list_worktrees()
        paths = [str(w.path) for w in worktrees]
        assert str(wt.path) not in paths

    async def test_delete_worktree_nonexistent(self, tmp_path: Path) -> None:
        """删除不存在的 worktree 返回 False。"""
        _init_git_repo(tmp_path)
        manager = await GitManager.create(tmp_path)

        success = await manager.delete_worktree(tmp_path / "nonexistent")
        assert success is False

    async def test_delete_worktree_no_repo(self, tmp_path: Path) -> None:
        """非 git 仓库返回 False。"""
        manager = GitManager(tmp_path)
        success = await manager.delete_worktree(tmp_path / "test")
        assert success is False


class TestWorktreeSwitch:
    """switch_worktree 测试。"""

    async def test_switch_worktree_success(self, tmp_path: Path) -> None:
        """成功切换 worktree。"""
        _init_git_repo(tmp_path)
        manager = await GitManager.create(tmp_path)

        wt = await manager.create_worktree("switch-test")
        assert wt is not None

        success = manager.switch_worktree(wt.path)
        assert success is True
        assert manager.workspace_root == wt.path

    async def test_switch_worktree_nonexistent(self, tmp_path: Path) -> None:
        """切换到不存在的路径返回 False。"""
        _init_git_repo(tmp_path)
        manager = await GitManager.create(tmp_path)

        success = manager.switch_worktree(tmp_path / "nonexistent")
        assert success is False


class TestWorktreeInfo:
    """WorktreeInfo 数据类测试。"""

    def test_to_dict(self) -> None:
        """to_dict 返回正确字典。"""
        wt = WorktreeInfo(
            path=Path("/tmp/test"),
            branch="codepilot/feature",
            head="abcdef1234567890",
            is_main=False,
        )
        d = wt.to_dict()
        assert d["path"] == "/tmp/test" or d["path"] == "\\tmp\\test"
        assert d["branch"] == "codepilot/feature"
        assert d["head"] == "abcdef12"  # 截断为 8 字符
        assert d["is_main"] == "False"

    def test_is_main_default(self) -> None:
        """默认 is_main 为 False。"""
        wt = WorktreeInfo(
            path=Path("/tmp/test"),
            branch="main",
            head="abcdef",
        )
        assert wt.is_main is False
