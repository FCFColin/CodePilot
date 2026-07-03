"""属性测试（Property-Based Testing）。

企业理由：属性测试使用 Hypothesis 自动生成大量随机输入，
验证代码的不变量（invariants）而非特定输入-输出对。
对于安全关键模块（路径沙箱、命令过滤器），属性测试能发现
传统单元测试遗漏的边缘情况。

参考：https://hypothesis.readthedocs.io/
"""

from __future__ import annotations

import os
from pathlib import Path

import pytest

# 条件导入 hypothesis——未安装时跳过所有测试
try:
    from hypothesis import HealthCheck, given, settings
    from hypothesis import strategies as st

    HYPOTHESIS_AVAILABLE = True
except ImportError:
    HYPOTHESIS_AVAILABLE = False

pytestmark = pytest.mark.skipif(
    not HYPOTHESIS_AVAILABLE,
    reason="hypothesis 未安装，跳过属性测试",
)

from codepilot_foundation.exceptions import SecurityError  # noqa: E402
from codepilot.security.command_filter import CommandFilter  # noqa: E402
from codepilot.security.paths import resolve_workspace_path  # noqa: E402

# ============================================================================
# 路径沙箱属性测试
# ============================================================================


class TestPathSandboxProperties:
    """路径沙箱的属性测试：验证不变量在任意输入下成立。"""

    @given(path=st.text(min_size=1, max_size=200))
    @settings(
        max_examples=200, suppress_health_check=[HealthCheck.function_scoped_fixture]
    )
    def test_resolved_path_never_escapes_workspace(
        self, path: str, tmp_path: Path
    ) -> None:
        """不变量：resolve_workspace_path 要么返回 workspace 内的路径，
        要么抛出 SecurityError，绝不返回 workspace 外的路径。

        这是最核心的安全不变量——任何输入都不应导致路径逃逸。
        """
        workspace = str(tmp_path)
        try:
            resolved = resolve_workspace_path(path, workspace)
            # 如果没有抛异常，解析后的路径必须在 workspace 内
            norm_resolved = os.path.normcase(os.path.realpath(resolved))
            norm_workspace = os.path.normcase(os.path.realpath(workspace))
            assert norm_resolved == norm_workspace or norm_resolved.startswith(
                norm_workspace + os.sep
            ), f"路径逃逸: {resolved} 不在 {workspace} 内"
        except SecurityError:
            # SecurityError 是预期行为——路径逃逸被正确拦截
            pass
        except OSError:
            # OSError 在路径包含非法字符时可能发生，也是可接受的
            pass

    @given(
        filename=st.text(
            alphabet=st.characters(
                whitelist_categories=("Ll", "Lu", "Nd"),
                whitelist_characters="_-. ",
            ),
            min_size=1,
            max_size=50,
        )
    )
    @settings(
        max_examples=100, suppress_health_check=[HealthCheck.function_scoped_fixture]
    )
    def test_simple_filename_always_in_workspace(
        self, filename: str, tmp_path: Path
    ) -> None:
        """不变量：不含路径分隔符的简单文件名始终在 workspace 内。"""
        workspace = str(tmp_path)
        resolved = resolve_workspace_path(filename, workspace)
        norm_resolved = os.path.normcase(os.path.realpath(resolved))
        norm_workspace = os.path.normcase(os.path.realpath(workspace))
        assert norm_resolved.startswith(norm_workspace)

    @given(
        depth=st.integers(min_value=1, max_value=10),
    )
    @settings(
        max_examples=50, suppress_health_check=[HealthCheck.function_scoped_fixture]
    )
    def test_nested_subdirectory_always_in_workspace(
        self, depth: int, tmp_path: Path
    ) -> None:
        """不变量：嵌套子目录路径始终在 workspace 内。"""
        workspace = str(tmp_path)
        # 创建嵌套目录
        nested = tmp_path
        for _ in range(depth):
            nested = nested / "sub"
        nested.mkdir(parents=True, exist_ok=True)

        rel_path = "/".join(["sub"] * depth)
        resolved = resolve_workspace_path(rel_path, workspace)
        norm_resolved = os.path.normcase(os.path.realpath(resolved))
        norm_workspace = os.path.normcase(os.path.realpath(workspace))
        assert (
            norm_resolved.startswith(norm_workspace + os.sep)
            or norm_resolved == norm_workspace
        )


# ============================================================================
# 命令过滤器属性测试
# ============================================================================


class TestCommandFilterProperties:
    """命令过滤器的属性测试：验证不变量在任意输入下成立。"""

    @given(command=st.text(min_size=0, max_size=200))
    @settings(max_examples=200)
    def test_filter_never_crashes(self, command: str) -> None:
        """不变量：CommandFilter 对任意输入不崩溃。

        命令过滤器是安全关键组件，任何输入都不应导致未处理异常。
        check() 返回 tuple[bool, str]，不抛异常。
        """
        cf = CommandFilter()
        result = cf.check(command)
        # 结果必须是 (bool, str) 元组
        assert isinstance(result, tuple)
        assert len(result) == 2
        assert isinstance(result[0], bool)
        assert isinstance(result[1], str)

    @given(cmd=st.sampled_from(["ls", "cat", "grep", "find", "echo", "pwd", "date"]))
    @settings(max_examples=50)
    def test_safe_commands_pass(self, cmd: str) -> None:
        """不变量：已知安全命令始终通过过滤（无黑名单模式时）。"""
        cf = CommandFilter(
            blacklist=[],
            whitelist_mode=False,
        )
        # 简单安全命令不应被拦截
        is_safe, reason = cf.check(cmd)
        assert is_safe is True, f"安全命令被拦截: {cmd}, reason: {reason}"

    @given(cmd=st.sampled_from(["sudo ls", "su root", "rm -rf /", "mkfs /dev/sda"]))
    @settings(max_examples=50)
    def test_dangerous_commands_blocked(self, cmd: str) -> None:
        """不变量：已知危险命令始终被拦截。"""
        cf = CommandFilter(
            blacklist=["rm -rf /", "mkfs*"],
            whitelist_mode=False,
        )
        is_safe, reason = cf.check(cmd)
        assert is_safe is False, f"危险命令未被拦截: {cmd}, reason: {reason}"

    @given(
        prefix=st.sampled_from(["sudo ", "su "]),
        suffix=st.text(min_size=0, max_size=50),
    )
    @settings(max_examples=50)
    def test_privilege_escalation_always_blocked(
        self, prefix: str, suffix: str
    ) -> None:
        """不变量：以 sudo/su 开头的命令始终被拦截。"""
        cf = CommandFilter(
            blacklist=[],
            whitelist_mode=False,
        )
        command = prefix + suffix
        is_safe, reason = cf.check(command)
        assert is_safe is False, f"提权命令未被拦截: {command!r}, reason: {reason}"


# ============================================================================
# 迁移函数属性测试
# ============================================================================


class TestMigrationProperties:
    """迁移函数的属性测试。"""

    @given(
        data=st.dictionaries(
            keys=st.text(min_size=1, max_size=20),
            values=st.one_of(
                st.text(),
                st.integers(),
                st.booleans(),
                st.floats(allow_nan=False, allow_infinity=False),
            ),
            min_size=0,
            max_size=10,
        )
    )
    @settings(max_examples=100)
    def test_migrate_then_rollback_is_identity(self, data: dict) -> None:
        """不变量：迁移后回滚应恢复原始数据（至少保留原始字段）。

        migrate(v0→v1) 然后 rollback(v1→v0) 应移除 schema_version 字段，
        其他字段保持不变。
        """
        from codepilot_foundation.migrations import (
            SESSION_MIGRATIONS,
            SESSION_ROLLBACKS,
            migrate,
            rollback,
        )

        original = dict(data)
        # 向前迁移
        migrated = migrate(dict(data), SESSION_MIGRATIONS, target_version=1)
        assert migrated.get("schema_version") == 1
        # 原始字段应保留
        for key in original:
            assert key in migrated
            assert migrated[key] == original[key]

        # 回滚
        rolled_back = rollback(dict(migrated), SESSION_ROLLBACKS, target_version=0)
        # schema_version 应被移除
        assert "schema_version" not in rolled_back
        # 其他字段应保留
        for key in original:
            assert key in rolled_back
            assert rolled_back[key] == original[key]
